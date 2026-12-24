import type { D1Database, D1PreparedStatement } from './env';

/**
 * The audit log (D-187, D-189): what was done to accounts and prices, by
 * whom, when, and what it was before and after.
 *
 * Written for every role granted or taken away at sign-in, every account
 * deleted, and every admin action (D-189). The admin console reads it. Kept
 * small: ids rather than copies of people's details, so deleting an account
 * leaves an entry that says it happened without keeping who they were.
 */

type Fact = string | number | boolean | null;

export type AuditEntry = {
  /** What happened, as `area.verb`: "role.granted", "account.deleted", "admin.user.plan-changed". */
  readonly action: string;
  readonly actorId?: string | null;
  readonly targetType?: string | null;
  readonly targetId?: string | null;
  /** A few facts, never secrets or codes. */
  readonly detail?: Readonly<Record<string, Fact>>;
  /** What the thing changed was before, and after: plain facts, never a person's details. */
  readonly before?: Readonly<Record<string, Fact>> | null;
  readonly after?: Readonly<Record<string, Fact>> | null;
  readonly ip?: string | null;
};

export async function recordAudit(db: D1Database, entry: AuditEntry, now: number = Date.now()): Promise<void> {
  await auditStatement(db, entry, now).run();
}

/** Several audit lines in one trip to the database. */
export async function recordAudits(db: D1Database, entries: readonly AuditEntry[], now: number = Date.now()): Promise<void> {
  if (entries.length > 0) await db.batch(entries.map((entry) => auditStatement(db, entry, now)));
}

function auditStatement(db: D1Database, entry: AuditEntry, now: number): D1PreparedStatement {
  return db
    .prepare('INSERT INTO audit_log (id, at, action, actor_id, target_type, target_id, detail, ip, before, after) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(
      crypto.randomUUID(),
      now,
      entry.action,
      entry.actorId ?? null,
      entry.targetType ?? null,
      entry.targetId ?? null,
      entry.detail === undefined ? null : JSON.stringify(entry.detail),
      entry.ip ?? null,
      entry.before === undefined || entry.before === null ? null : JSON.stringify(entry.before),
      entry.after === undefined || entry.after === null ? null : JSON.stringify(entry.after),
    );
}

export type AuditRecord = {
  readonly id: string;
  readonly at: number;
  readonly action: string;
  readonly actorId: string | null;
  /** The actor's address now, or null when the account is gone or it was the system. */
  readonly actorEmail: string | null;
  readonly targetType: string | null;
  readonly targetId: string | null;
  /** The target account's address now, or null when it is gone (or not an account). */
  readonly targetEmail: string | null;
  readonly detail: Record<string, Fact> | null;
  readonly before: Record<string, Fact> | null;
  readonly after: Record<string, Fact> | null;
};

export type AuditFilter = {
  /** The start of the action, such as "admin.user" or "pricing". */
  readonly action?: string;
  /** An actor's id, or part of their address. */
  readonly actor?: string;
  /** A target's id, or part of its address. */
  readonly target?: string;
  /** Milliseconds since 1970: from, inclusive, and to, exclusive. */
  readonly from?: number;
  readonly to?: number;
  readonly limit?: number;
  readonly offset?: number;
};

function parseFacts(text: string | null): Record<string, Fact> | null {
  if (text === null) return null;
  try {
    const value = JSON.parse(text) as unknown;
    return typeof value === 'object' && value !== null ? value as Record<string, Fact> : null;
  } catch {
    return null;
  }
}

/** Escapes LIKE's own characters, so a search for "50%" means fifty per cent. */
export function likePattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/** The log, newest first, with the filters the console offers. */
export async function listAudit(db: D1Database, filter: AuditFilter = {}): Promise<{ readonly entries: AuditRecord[]; readonly more: boolean }> {
  const where: string[] = [];
  const binds: unknown[] = [];
  if (filter.action !== undefined && filter.action !== '') {
    where.push("(a.action = ? OR a.action LIKE ? ESCAPE '\\')");
    binds.push(filter.action, `${filter.action.replace(/[\\%_]/g, (c) => `\\${c}`)}.%`);
  }
  if (filter.actor !== undefined && filter.actor !== '') {
    where.push("(a.actor_id = ? OR actor.email LIKE ? ESCAPE '\\')");
    binds.push(filter.actor, likePattern(filter.actor.toLowerCase()));
  }
  if (filter.target !== undefined && filter.target !== '') {
    where.push("(a.target_id = ? OR target.email LIKE ? ESCAPE '\\')");
    binds.push(filter.target, likePattern(filter.target.toLowerCase()));
  }
  if (filter.from !== undefined) { where.push('a.at >= ?'); binds.push(filter.from); }
  if (filter.to !== undefined) { where.push('a.at < ?'); binds.push(filter.to); }
  const limit = Math.min(Math.max(1, Math.floor(filter.limit ?? 50)), 200);
  const offset = Math.max(0, Math.floor(filter.offset ?? 0));
  const { results } = await db.prepare(
    'SELECT a.id, a.at, a.action, a.actor_id, actor.email AS actor_email, a.target_type, a.target_id, '
    + "CASE WHEN a.target_type = 'user' THEN target.email END AS target_email, a.detail, a.before, a.after "
    + 'FROM audit_log a LEFT JOIN "user" actor ON actor.id = a.actor_id LEFT JOIN "user" target ON target.id = a.target_id '
    + `${where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY a.at DESC, a.id LIMIT ? OFFSET ?`,
  ).bind(...binds, limit + 1, offset).all<{
    id: string; at: number; action: string; actor_id: string | null; actor_email: string | null; target_type: string | null;
    target_id: string | null; target_email: string | null; detail: string | null; before: string | null; after: string | null;
  }>();
  const entries = results.slice(0, limit).map((r) => ({
    id: r.id,
    at: r.at,
    action: r.action,
    actorId: r.actor_id,
    actorEmail: r.actor_email,
    targetType: r.target_type,
    targetId: r.target_id,
    targetEmail: r.target_email,
    detail: parseFacts(r.detail),
    before: parseFacts(r.before),
    after: parseFacts(r.after),
  }));
  return { entries, more: results.length > limit };
}
