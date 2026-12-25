import type { D1Database } from './env';
import type { LimitVerdict } from './limits';

/**
 * Limits on the Worker's own routes (D-189): the plans API and the admin
 * console. Better Auth limits its own routes (server/auth.ts); these are not
 * Better Auth's, so they are limited here the same way: in D1, because each
 * request may land on a different Worker, with one statement per request so
 * two at once cannot both slip under, and keyed by a hash so the table holds
 * no addresses.
 */

export type ApiLimit = { readonly name: string; readonly windowMs: number; readonly max: number };

export const API_LIMITS = {
  /** Starting a trial: ten tries a visitor in ten minutes. */
  trialStart: { name: 'trial-start', windowMs: 10 * 60_000, max: 10 },
  /** Fixing a price for an order: thirty a visitor a minute. */
  quote: { name: 'quote', windowMs: 60_000, max: 30 },
  /** Placing an order (D-190): five an account an hour, and ten a visitor. */
  orderAccount: { name: 'order-account', windowMs: 60 * 60_000, max: 5 },
  orderIp: { name: 'order-ip', windowMs: 60 * 60_000, max: 10 },
  /** Team changes (D-190): thirty an account in ten minutes; invitations send email. */
  team: { name: 'team', windowMs: 10 * 60_000, max: 30 },
  /** Checking a team's company domain in DNS (D-201): ten an account an hour. */
  domainVerify: { name: 'domain-verify', windowMs: 60 * 60_000, max: 10 },
  /** Looking up an invitation or a quote link: thirty a visitor a minute. */
  lookup: { name: 'lookup', windowMs: 60_000, max: 30 },
  /** The admin console's reads: three hundred an admin a minute, plenty for paging and searching. */
  adminRead: { name: 'admin-read', windowMs: 60_000, max: 300 },
  /** Its changes: sixty an admin a minute. */
  adminWrite: { name: 'admin-write', windowMs: 60_000, max: 60 },
  /** Recovery codes, strictly: five tries an admin an hour, and ten an address. */
  recoveryCodeAccount: { name: 'recovery-code-account', windowMs: 60 * 60_000, max: 5 },
  recoveryCodeIp: { name: 'recovery-code-ip', windowMs: 60 * 60_000, max: 10 },
  /** Cloud save's reads (D-195): six hundred an account a minute, for opening a project and its media on a new device. */
  cloudRead: { name: 'cloud-read', windowMs: 60_000, max: 600 },
  /** Its saves, deletes and restores: one hundred and twenty an account a minute; saves are debounced. */
  cloudWrite: { name: 'cloud-write', windowMs: 60_000, max: 120 },
  /** Media uploads, counting each part: six hundred an account in ten minutes (about 4.8 GB in 8 MB parts). */
  cloudUpload: { name: 'cloud-upload', windowMs: 10 * 60_000, max: 600 },
  /** New comments on team designs (D-202): thirty an account in ten minutes; a mention sends email. */
  comment: { name: 'comment', windowMs: 10 * 60_000, max: 30 },
  /** Team messages (D-206): sending, sixty an account in ten minutes; a message can send an email. */
  message: { name: 'message', windowMs: 10 * 60_000, max: 60 },
  /** Their reads, polled while the Inbox is open: six hundred an account a minute. */
  messageRead: { name: 'message-read', windowMs: 60_000, max: 600 },
  /** Their other changes (edit, delete, read, start a conversation, settings): one hundred and twenty a minute. */
  messageWrite: { name: 'message-write', windowMs: 60_000, max: 120 },
  /** The profile (D-204): a name or a picture changed, thirty an account in ten minutes. */
  profile: { name: 'profile', windowMs: 10 * 60_000, max: 30 },
  /** Pictures shown in headers and team lists: six hundred an account a minute. */
  avatarRead: { name: 'avatar-read', windowMs: 60_000, max: 600 },
  /** Posting to social media (D-226): reads, polled while a post is processing, one hundred and twenty a minute. */
  socialRead: { name: 'social-read', windowMs: 60_000, max: 120 },
  /** Connecting an account and its return: twenty an account in ten minutes. */
  socialConnect: { name: 'social-connect', windowMs: 10 * 60_000, max: 20 },
  /** Disconnecting, and starting, finishing or deleting a file: sixty in ten minutes. */
  socialWrite: { name: 'social-write', windowMs: 10 * 60_000, max: 60 },
  /** File parts: three hundred in ten minutes (about 2.4 GB in 8 MB parts). */
  socialUpload: { name: 'social-upload', windowMs: 10 * 60_000, max: 300 },
  /** Posts: twenty an account an hour, each to up to six accounts. */
  socialPost: { name: 'social-post', windowMs: 60 * 60_000, max: 20 },
  /** AI design and captions (D-230): ten an account a minute; each also takes monthly credits. */
  aiDesign: { name: 'ai-design', windowMs: 60_000, max: 10 },
  /** Subtitles (D-239): parts of two minutes each, so twelve a minute covers ten minutes of sound twice over. */
  aiSubtitles: { name: 'ai-subtitles', windowMs: 60_000, max: 12 },
} as const satisfies Record<string, ApiLimit>;

async function keyFor(limit: ApiLimit, who: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${limit.name}:${who}`));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Counts one more request from `who` (an IP address or an account id) and says whether it may go ahead. */
export async function takeApiAllowance(db: D1Database, limit: ApiLimit, who: string, now: number = Date.now()): Promise<LimitVerdict> {
  const key = await keyFor(limit, who);
  const row = await db
    .prepare(
      `INSERT INTO api_rate_limit (key, count, window_start) VALUES (?1, 1, ?2)
       ON CONFLICT(key) DO UPDATE SET
         count = CASE WHEN ?2 - window_start >= ?3 THEN 1 ELSE count + 1 END,
         window_start = CASE WHEN ?2 - window_start >= ?3 THEN ?2 ELSE window_start END
       RETURNING count, window_start`,
    )
    .bind(key, now, limit.windowMs)
    .first<{ count: number; window_start: number }>();
  // Now and then the old windows are cleared away: one cheap statement.
  if (Math.random() < 0.02) await db.prepare('DELETE FROM api_rate_limit WHERE window_start < ?').bind(now - 60 * 60_000).run();
  if (row === null || row.count <= limit.max) return { allowed: true };
  return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((row.window_start + limit.windowMs - now) / 1000)) };
}
