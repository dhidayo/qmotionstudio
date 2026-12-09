import type { D1Database } from './env';
import { PRODUCT, type Email } from './email/templates';

/**
 * How an admin gets into the console (D-189, the owner's addition): with a
 * passkey, or once with a recovery code when the passkeys are lost.
 *
 * - Each session records how it was signed in (`signInMethod`, set by the
 *   session hook in server/auth.ts from the endpoint that made it), and the
 *   admin guard (server/admin.ts) lets in only a passkey session.
 * - Ten recovery codes at a time, shown once. Only a keyed hash of each is
 *   kept. A code works once, only for an admin who is already signed in by
 *   another way (a code by email or Google), so a stolen list alone is not
 *   enough; and it gives a session that can do nothing but add a new passkey.
 */

export type SignInMethod = 'passkey' | 'email-code' | 'google' | 'recovery' | 'other';

/** The recovery endpoint's path under /api/auth (server/adminRecovery.ts). */
export const RECOVERY_SIGN_IN_PATH = '/admin-recovery/sign-in';

/** How a session was made, from the path of the Better Auth endpoint that made it. */
export function signInMethodFor(path: string | null | undefined): SignInMethod {
  if (path === '/passkey/verify-authentication') return 'passkey';
  if (path === '/sign-in/email-otp') return 'email-code';
  if (path?.startsWith('/callback/') === true || path === '/sign-in/social') return 'google';
  if (path === RECOVERY_SIGN_IN_PATH) return 'recovery';
  return 'other';
}

export function readSignInMethod(session: { readonly signInMethod?: unknown } | null | undefined): SignInMethod {
  const value = session?.signInMethod;
  return value === 'passkey' || value === 'email-code' || value === 'google' || value === 'recovery' ? value : 'other';
}

/* ── Recovery codes ─────────────────────────────────────────────────────── */

export const RECOVERY_CODE_COUNT = 10;
/** Twelve characters from 32 (60 bits each), written in threes of four: "K7QM-2XPA-9RTD". */
const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const CODE_CHARS = 12;

export function newRecoveryCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(CODE_CHARS));
  // 256 is a multiple of 32, so each character is equally likely.
  const chars = [...bytes].map((b) => ALPHABET[b % ALPHABET.length] ?? '2').join('');
  return `${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8)}`;
}

/** As typed: any case, with or without the dashes and spaces. Null when it cannot be a code. */
export function normaliseRecoveryCode(typed: string): string | null {
  const plain = typed.toUpperCase().replace(/[\s-]/g, '');
  if (plain.length !== CODE_CHARS) return null;
  for (const c of plain) if (!ALPHABET.includes(c)) return null;
  return plain;
}

/** A code's keyed hash (HMAC-SHA-256 with the service's secret), so a copied table does not give the codes. */
export async function hashRecoveryCode(secret: string, userId: string, code: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`admin-recovery:${userId}:${code}`));
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Makes ten new codes for the admin, replacing every old one, and returns them: the only time they are seen. */
export async function replaceRecoveryCodes(db: D1Database, secret: string, userId: string, now: number): Promise<string[]> {
  const codes = Array.from({ length: RECOVERY_CODE_COUNT }, newRecoveryCode);
  const rows = await Promise.all(codes.map(async (code) => ({ id: crypto.randomUUID(), hash: await hashRecoveryCode(secret, userId, normaliseRecoveryCode(code) ?? '') })));
  await db.batch([
    db.prepare('DELETE FROM admin_recovery_code WHERE user_id = ?').bind(userId),
    ...rows.map((r) => db.prepare('INSERT INTO admin_recovery_code (id, user_id, code_hash, created_at, used_at) VALUES (?, ?, ?, ?, NULL)').bind(r.id, userId, r.hash, now)),
  ]);
  return codes;
}

export type RecoveryCodeState = { readonly left: number; readonly createdAt: number | null };

export async function recoveryCodeState(db: D1Database, userId: string): Promise<RecoveryCodeState> {
  const row = await db.prepare('SELECT SUM(CASE WHEN used_at IS NULL THEN 1 ELSE 0 END) AS left_count, MAX(created_at) AS created FROM admin_recovery_code WHERE user_id = ?')
    .bind(userId).first<{ left_count: number | null; created: number | null }>();
  return { left: row?.left_count ?? 0, createdAt: row?.created ?? null };
}

/**
 * Uses one code: true when it was one of the admin's unused codes, which is
 * then spent. A single statement, so the same code cannot be used twice at once.
 */
export async function useRecoveryCode(db: D1Database, secret: string, userId: string, typed: string, now: number): Promise<boolean> {
  const code = normaliseRecoveryCode(typed);
  if (code === null) return false;
  const hash = await hashRecoveryCode(secret, userId, code);
  const result = await db.prepare('UPDATE admin_recovery_code SET used_at = ? WHERE user_id = ? AND code_hash = ? AND used_at IS NULL')
    .bind(now, userId, hash).run();
  return result.meta.changes === 1;
}

/* ── Passkeys ───────────────────────────────────────────────────────────── */

export type PasskeyRow = { readonly id: string; readonly name: string | null; readonly createdAt: number | null };

export async function passkeysOf(db: D1Database, userId: string): Promise<PasskeyRow[]> {
  const rows = await db.prepare('SELECT id, name, createdAt FROM passkey WHERE userId = ? ORDER BY createdAt').bind(userId)
    .all<{ id: string; name: string | null; createdAt: string | number | null }>();
  return rows.results.map((r) => {
    const ms = r.createdAt === null ? Number.NaN : typeof r.createdAt === 'number' ? r.createdAt : Date.parse(r.createdAt);
    return { id: r.id, name: r.name, createdAt: Number.isFinite(ms) ? ms : null };
  });
}

/** Admins should have at least this many passkeys: a phone and a laptop, say. */
export const ADMIN_PASSKEYS_WANTED = 2;

/* ── The email to the admin ─────────────────────────────────────────────── */

export type SecurityEvent = 'recovery-code-used' | 'passkey-added' | 'passkey-removed' | 'recovery-codes-created';

const EVENT_WORDS: Readonly<Record<SecurityEvent, { readonly subject: string; readonly line: string }>> = {
  'recovery-code-used': { subject: 'A recovery code was used on your admin account', line: 'One of your admin recovery codes was used to reach the admin console.' },
  'passkey-added': { subject: 'A passkey was added to your admin account', line: 'A new passkey was added to your admin account.' },
  'passkey-removed': { subject: 'A passkey was removed from your admin account', line: 'A passkey was removed from your admin account.' },
  'recovery-codes-created': { subject: 'New admin recovery codes were made', line: 'New recovery codes were made for your admin account. The old ones no longer work.' },
};

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** Tells the admin about a change to how they get in, so one they did not make is noticed. */
export function adminSecurityEmail(to: string, event: SecurityEvent, at: number, extra: string | null = null): Email {
  const words = EVENT_WORDS[event];
  const when = new Intl.DateTimeFormat('en-GB', { dateStyle: 'full', timeStyle: 'short', timeZone: 'UTC' }).format(at);
  const lines = [
    'Hello,',
    '',
    words.line,
    ...(extra === null ? [] : [extra]),
    `When: ${when} (UTC).`,
    '',
    'If this was you, there is nothing to do.',
    'If it was not, sign in to the admin console with a passkey now, remove any passkey you do not know, and make new recovery codes.',
    '',
    PRODUCT,
  ];
  const text = lines.join('\n');
  const html = `<!doctype html>
<html lang="en-GB">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(words.subject)}</title></head>
<body style="margin:0;padding:24px;background:#f7f2ea;font-family:Inter,Segoe UI,Helvetica,Arial,sans-serif;color:#2a2420;">
  <div style="max-width:480px;margin:0 auto;background:#ffffff;border:1px solid #e6ddd0;border-radius:16px;padding:28px;">
    ${lines.filter((l) => l !== '' && l !== PRODUCT).map((l) => `<p style="margin:0 0 12px;font-size:15px;line-height:1.5;">${escapeHtml(l)}</p>`).join('\n    ')}
  </div>
  <p style="max-width:480px;margin:16px auto 0;font-size:12px;color:#6b6058;text-align:center;">${PRODUCT}</p>
</body>
</html>`;
  return { to, subject: words.subject, text, html };
}
