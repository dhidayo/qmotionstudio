import { ATTACHMENTS_MAX, type Attachment } from '../src/messages/attachmentRules';
import type { D1Database, R2Bucket } from './env';

/**
 * Files on team messages and design comments (D-234): attaching checked
 * uploads, listing them, and marking and removing them. Kept apart from the
 * routes (server/attachments.ts) so the message and comment stores can use it
 * without depending on the routes.
 */

export type ParentKind = 'message' | 'comment';

/** An upload never sent is removed after this long. */
const PENDING_MS = 24 * 60 * 60_000;

type Row = {
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly bytes: number;
};

const toAttachment = (row: Row): Attachment => ({ id: row.id, name: row.name, type: row.type, bytes: row.bytes });

/* ── Attaching, listing and removing, for messages and comments ─────────── */

export type Pending = { readonly ok: true; readonly ids: readonly string[]; readonly attachments: readonly Attachment[] } | { readonly ok: false; readonly message: string };

/**
 * The caller's own uploads, not yet sent, in their team, for a new message or
 * comment; checked before the message or comment is written. Nothing is
 * changed until `claimAttachments`.
 */
export async function pendingAttachments(db: D1Database, actorId: string, teamOwnerId: string, value: unknown): Promise<Pending> {
  if (value === undefined || value === null) return { ok: true, ids: [], attachments: [] };
  if (!Array.isArray(value) || value.some((id) => typeof id !== 'string' || !/^[A-Za-z0-9-]{1,64}$/.test(id))) {
    return { ok: false, message: 'Attach files that were sent up first.' };
  }
  const ids = [...new Set(value as string[])];
  if (ids.length > ATTACHMENTS_MAX) return { ok: false, message: `Attach up to ${String(ATTACHMENTS_MAX)} files at a time.` };
  if (ids.length === 0) return { ok: true, ids: [], attachments: [] };
  const marks = ids.map(() => '?').join(', ');
  const { results } = await db
    .prepare(`SELECT id, name, type, bytes FROM attachment WHERE id IN (${marks}) AND uploader_id = ? AND team_owner_id = ? AND parent_id IS NULL AND deleted_at IS NULL`)
    .bind(...ids, actorId, teamOwnerId).all<Row>();
  if (results.length !== ids.length) return { ok: false, message: 'A file you attached is not there any more. Attach it again.' };
  const byId = new Map(results.map((r) => [r.id, r]));
  return { ok: true, ids, attachments: ids.map((id) => byId.get(id)).filter((r): r is Row => r !== undefined).map(toAttachment) };
}

/** Attaches checked uploads to the message or comment just written. */
export async function claimAttachments(db: D1Database, ids: readonly string[], kind: ParentKind, parentId: string): Promise<void> {
  if (ids.length === 0) return;
  const marks = ids.map(() => '?').join(', ');
  await db.prepare(`UPDATE attachment SET parent_kind = ?, parent_id = ? WHERE id IN (${marks}) AND parent_id IS NULL`)
    .bind(kind, parentId, ...ids).run();
}

/** The files on each of these messages or comments, in the order they were sent up. */
export async function attachmentsOf(db: D1Database, kind: ParentKind, parentIds: readonly string[]): Promise<Map<string, Attachment[]>> {
  const found = new Map<string, Attachment[]>();
  // D1 takes at most 100 bound values a statement.
  for (let at = 0; at < parentIds.length; at += 90) {
    const slice = parentIds.slice(at, at + 90);
    const marks = slice.map(() => '?').join(', ');
    const { results } = await db
      .prepare(`SELECT id, parent_id, name, type, bytes FROM attachment WHERE parent_kind = ? AND parent_id IN (${marks}) AND deleted_at IS NULL ORDER BY created_at, id`)
      .bind(kind, ...slice).all<{ id: string; parent_id: string; name: string; type: string; bytes: number }>();
    for (const row of results) found.set(row.parent_id, [...(found.get(row.parent_id) ?? []), toAttachment(row)]);
  }
  return found;
}

/** Marks the files of these messages or comments for removal; the daily job removes them. */
export async function dropAttachments(db: D1Database, kind: ParentKind, parentIds: readonly string[], now: number): Promise<void> {
  for (let at = 0; at < parentIds.length; at += 90) {
    const slice = parentIds.slice(at, at + 90);
    const marks = slice.map(() => '?').join(', ');
    await db.prepare(`UPDATE attachment SET deleted_at = ? WHERE parent_kind = ? AND parent_id IN (${marks}) AND deleted_at IS NULL`)
      .bind(now, kind, ...slice).run();
  }
}

/** Marks every file a person sent, when their account is deleted. */
export async function dropAttachmentsOf(db: D1Database, uploaderId: string, now: number): Promise<void> {
  await db.prepare('UPDATE attachment SET deleted_at = ? WHERE uploader_id = ? AND deleted_at IS NULL').bind(now, uploaderId).run();
}

/**
 * The daily job: removes marked files, files whose message or comment has
 * gone, and uploads never sent within a day, from R2 and from the table.
 */
export async function sweepAttachments(db: D1Database, bucket: R2Bucket | undefined, now: number): Promise<{ readonly attachmentsRemoved: number }> {
  if (bucket === undefined) return { attachmentsRemoved: 0 };
  // In parts joined by UNION, so each part can use its own index rather than one OR reading every row.
  const { results } = await db.prepare(`
    SELECT id, key FROM attachment WHERE deleted_at IS NOT NULL
    UNION SELECT id, key FROM attachment WHERE parent_id IS NULL AND created_at < ?1
    UNION SELECT a.id, a.key FROM attachment a WHERE a.parent_kind = 'message' AND NOT EXISTS (SELECT 1 FROM team_message m WHERE m.id = a.parent_id AND m.deleted_at IS NULL)
    UNION SELECT a.id, a.key FROM attachment a WHERE a.parent_kind = 'comment' AND NOT EXISTS (SELECT 1 FROM design_comment c WHERE c.id = a.parent_id AND c.deleted_at IS NULL)
     LIMIT 500`).bind(now - PENDING_MS).all<{ id: string; key: string }>();
  if (results.length === 0) return { attachmentsRemoved: 0 };
  await bucket.delete(results.map((r) => r.key));
  for (let at = 0; at < results.length; at += 90) {
    const slice = results.slice(at, at + 90).map((r) => r.id);
    await db.prepare(`DELETE FROM attachment WHERE id IN (${slice.map(() => '?').join(', ')})`).bind(...slice).run();
  }
  return { attachmentsRemoved: results.length };
}
