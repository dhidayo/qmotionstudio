import type { D1Database } from './env';

/**
 * The audit log (D-187): what was done to accounts, by whom, when.
 *
 * Written for every role granted or taken away at sign-in, every account
 * deleted and every admin request. The admin console (D-190) reads it. Kept
 * small: ids rather than copies of people's details, so deleting an account
 * leaves an entry that says it happened without keeping who they were.
 */
export type AuditEntry = {
  /** What happened, as `area.verb`: "role.granted", "account.deleted", "admin.list-users". */
  readonly action: string;
  readonly actorId?: string | null;
  readonly targetType?: string | null;
  readonly targetId?: string | null;
  /** A few facts, never secrets or codes. */
  readonly detail?: Readonly<Record<string, string | number | boolean | null>>;
  readonly ip?: string | null;
};

export async function recordAudit(db: D1Database, entry: AuditEntry, now: number = Date.now()): Promise<void> {
  await db
    .prepare('INSERT INTO audit_log (id, at, action, actor_id, target_type, target_id, detail, ip) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(
      crypto.randomUUID(),
      now,
      entry.action,
      entry.actorId ?? null,
      entry.targetType ?? null,
      entry.targetId ?? null,
      entry.detail === undefined ? null : JSON.stringify(entry.detail),
      entry.ip ?? null,
    )
    .run();
}
