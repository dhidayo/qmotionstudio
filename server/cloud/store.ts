import type { D1Database, D1PreparedStatement, R2Bucket } from '../env';
import { marks, slices } from '../sqlIn';
import type { CloudStorage } from '../plans/storage';
import type { CloudProjectSummary, CloudVersionSummary } from '../../src/cloud/rules';
import { lookOf } from '../../src/cloud/pictures';
import { deleteAllPictures, deletePictures } from './pictures';

/**
 * Cloud save's rows and objects (D-195): D1 holds the projects, their
 * versions and which media each version refers to; R2 holds the media, once
 * per account by SHA-256, at `m/<owner>/<hash>`.
 *
 * Every query here takes the owner's id and puts it first in its WHERE: an
 * id from the browser only ever narrows within the signed-in account.
 */

export const mediaKey = (ownerId: string, hash: string): string => `m/${ownerId}/${hash}`;

/** Media no version refers to is kept this long, so a file can arrive before the document that uses it. */
export const ORPHAN_GRACE_MS = 60 * 60_000;

/** Parts of a large upload left unfinished this long are abandoned. */
export const UPLOAD_GRACE_MS = 24 * 60 * 60_000;

export type VersionKind = CloudVersionSummary['kind'];

type ProjectRow = { id: string; name: string; updated_at: number; size: number; current_version: number; last_version: number };

function toSummary(row: ProjectRow): CloudProjectSummary {
  return { id: row.id, name: row.name, updatedAt: row.updated_at, size: row.size, currentVersion: row.current_version };
}

export async function listProjects(db: D1Database, ownerId: string): Promise<CloudProjectSummary[]> {
  // With each design's kind, shape and picture (D-221).
  const { results } = await db
    .prepare('SELECT id, name, updated_at, size, current_version, last_version, mode, aspect, picture_hash FROM cloud_project WHERE owner_id = ? ORDER BY updated_at DESC')
    .bind(ownerId).all<ProjectRow & { mode: string | null; aspect: string | null; picture_hash: string | null }>();
  return results.map((row) => ({ ...toSummary(row), ...lookOf(row), picture: row.picture_hash }));
}

export async function getProject(db: D1Database, ownerId: string, id: string): Promise<(CloudProjectSummary & { readonly lastVersion: number }) | null> {
  const row = await db
    .prepare('SELECT id, name, updated_at, size, current_version, last_version FROM cloud_project WHERE owner_id = ? AND id = ?')
    .bind(ownerId, id).first<ProjectRow>();
  return row === null ? null : { ...toSummary(row), lastVersion: row.last_version };
}

export type StoredVersion = { readonly version: number; readonly createdAt: number; readonly kind: VersionKind; readonly name: string; readonly schemaVersion: number; readonly document: string };

export async function getVersion(db: D1Database, ownerId: string, projectId: string, version: number): Promise<StoredVersion | null> {
  const row = await db
    .prepare('SELECT version, created_at, kind, name, schema_version, document FROM cloud_version WHERE owner_id = ? AND project_id = ? AND version = ?')
    .bind(ownerId, projectId, version)
    .first<{ version: number; created_at: number; kind: VersionKind; name: string; schema_version: number; document: string }>();
  return row === null ? null : { version: row.version, createdAt: row.created_at, kind: row.kind, name: row.name, schemaVersion: row.schema_version, document: row.document };
}

export async function listVersions(db: D1Database, ownerId: string, projectId: string, current: number): Promise<CloudVersionSummary[]> {
  // Who saved each (D-202): the owner, or a team member editing a shared design.
  const { results } = await db
    .prepare(`SELECT v.version, v.created_at, v.kind, v.name, v.size, v.saved_by, u.name AS saver_name, u.email AS saver_email
                FROM cloud_version v LEFT JOIN "user" u ON u.id = v.saved_by
               WHERE v.owner_id = ? AND v.project_id = ? ORDER BY v.version DESC`)
    .bind(ownerId, projectId)
    .all<{ version: number; created_at: number; kind: VersionKind; name: string; size: number; saved_by: string | null; saver_name: string | null; saver_email: string | null }>();
  return results.map((r) => ({
    version: r.version, createdAt: r.created_at, kind: r.kind, name: r.name, size: r.size, current: r.version === current,
    savedBy: r.saved_by,
    savedByName: r.saved_by === null ? null : r.saver_name !== null && r.saver_name !== '' ? r.saver_name : r.saver_email ?? null,
  }));
}

/** Which of these hashes the account has stored. */
export async function storedHashes(db: D1Database, ownerId: string, hashes: readonly string[]): Promise<Set<string>> {
  const found = new Set<string>();
  // SQLite's limit on bound values is far above this; the chunks keep each statement small.
  for (let i = 0; i < hashes.length; i += 90) {
    const chunk = hashes.slice(i, i + 90);
    const marks = chunk.map(() => '?').join(', ');
    const { results } = await db
      .prepare(`SELECT hash FROM cloud_media WHERE owner_id = ? AND hash IN (${marks})`)
      .bind(ownerId, ...chunk).all<{ hash: string }>();
    for (const row of results) found.add(row.hash);
  }
  return found;
}

export type SaveInput = {
  readonly ownerId: string;
  readonly projectId: string;
  readonly name: string;
  readonly schemaVersion: number;
  readonly document: string;
  readonly hashes: readonly string[];
  /** The version the browser last had, or null for a project it has never saved. */
  readonly baseVersion: number | null;
  readonly kind?: 'save' | 'restore';
  /** Who saved it (D-202): the owner, or a team member editing a shared design. */
  readonly savedBy?: string;
  readonly now: number;
};

export type SaveResult =
  | { readonly outcome: 'saved'; readonly version: number }
  /** Another device saved first: that stays current, and this one is kept as `version`. */
  | { readonly outcome: 'conflict'; readonly version: number; readonly currentVersion: number };

/**
 * Writes a new version, with optimistic concurrency.
 *
 * The number is claimed first with one UPDATE … RETURNING, so two saves at
 * once never share one. The version becomes current only if the project is
 * still at the version the browser last saw; otherwise it is kept as a
 * conflict beside the newer one, and nothing is lost on either side.
 */
export async function saveVersion(db: D1Database, input: SaveInput): Promise<SaveResult> {
  const { ownerId, projectId, now } = input;
  const size = new TextEncoder().encode(input.document).length;
  const created = await db
    .prepare(`INSERT INTO cloud_project (owner_id, id, name, created_at, updated_at, size, current_version, last_version)
              VALUES (?, ?, ?, ?, ?, ?, 1, 1) ON CONFLICT (owner_id, id) DO NOTHING`)
    .bind(ownerId, projectId, input.name, now, now, size).run();
  let version: number;
  let saved: boolean;
  let currentVersion: number;
  if (created.meta.changes === 1) {
    version = 1;
    saved = true;
    currentVersion = 1;
  } else {
    const claimed = await db
      .prepare('UPDATE cloud_project SET last_version = last_version + 1 WHERE owner_id = ? AND id = ? RETURNING last_version, current_version')
      .bind(ownerId, projectId).first<{ last_version: number; current_version: number }>();
    if (claimed === null) throw new Error('The project went while it was being saved.');
    version = claimed.last_version;
    const moved = input.baseVersion === null ? { meta: { changes: 0 } } : await db
      .prepare('UPDATE cloud_project SET current_version = ?, name = ?, size = ?, updated_at = ? WHERE owner_id = ? AND id = ? AND current_version = ?')
      .bind(version, input.name, size, now, ownerId, projectId, input.baseVersion).run();
    saved = moved.meta.changes === 1;
    currentVersion = saved ? version : claimed.current_version;
  }
  const kind: VersionKind = saved ? input.kind ?? 'save' : 'conflict';
  await db
    .prepare('INSERT INTO cloud_version (owner_id, project_id, version, created_at, kind, name, schema_version, size, document, saved_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(ownerId, projectId, version, now, kind, input.name, input.schemaVersion, size, input.document, input.savedBy ?? ownerId).run();
  const unique = [...new Set(input.hashes)];
  for (const hash of unique) {
    await db
      .prepare('INSERT OR IGNORE INTO cloud_version_media (owner_id, project_id, version, hash) VALUES (?, ?, ?, ?)')
      .bind(ownerId, projectId, version, hash).run();
  }
  return saved ? { outcome: 'saved', version } : { outcome: 'conflict', version, currentVersion };
}

/** Keeps the newest `keep` versions and the current one; returns how many went. */
export async function trimVersions(db: D1Database, ownerId: string, projectId: string, keep: number): Promise<number> {
  const project = await getProject(db, ownerId, projectId);
  if (project === null) return 0;
  const gone = await db
    .prepare(`DELETE FROM cloud_version WHERE owner_id = ?1 AND project_id = ?2 AND version != ?3 AND version NOT IN (
                SELECT version FROM cloud_version WHERE owner_id = ?1 AND project_id = ?2 ORDER BY version DESC LIMIT ?4)`)
    .bind(ownerId, projectId, project.currentVersion, Math.max(1, keep)).run();
  await db
    .prepare(`DELETE FROM cloud_version_media WHERE owner_id = ?1 AND project_id = ?2 AND version NOT IN (
                SELECT version FROM cloud_version WHERE owner_id = ?1 AND project_id = ?2)`)
    .bind(ownerId, projectId).run();
  return gone.meta.changes;
}

/** Everything stored for one design, as statements, so many designs go in one trip (and all or nothing). */
function projectDeletes(db: D1Database, ownerId: string, projectId: string): D1PreparedStatement[] {
  return [
    db.prepare('DELETE FROM cloud_project WHERE owner_id = ? AND id = ?').bind(ownerId, projectId),
    db.prepare('DELETE FROM cloud_version WHERE owner_id = ? AND project_id = ?').bind(ownerId, projectId),
    db.prepare('DELETE FROM cloud_version_media WHERE owner_id = ? AND project_id = ?').bind(ownerId, projectId),
    // Shared with a team (D-202): it stops being a team design, and its comments go with it.
    db.prepare('DELETE FROM team_design WHERE project_owner_id = ? AND project_id = ?').bind(ownerId, projectId),
    db.prepare('DELETE FROM design_comment_mention WHERE comment_id IN (SELECT id FROM design_comment WHERE project_owner_id = ? AND project_id = ?)').bind(ownerId, projectId),
    // Files on its comments (D-234) are then removed by the daily sweep, which looks for comments that are gone.
    db.prepare('DELETE FROM design_comment WHERE project_owner_id = ? AND project_id = ?').bind(ownerId, projectId),
    // Filed in folders (D-224): it leaves them.
    db.prepare('DELETE FROM design_folder_item WHERE project_owner_id = ? AND project_id = ?').bind(ownerId, projectId),
  ];
}

export async function deleteProjectRows(db: D1Database, ownerId: string, projectId: string): Promise<boolean> {
  const [gone] = await db.batch(projectDeletes(db, ownerId, projectId));
  return gone?.meta.changes === 1;
}

/** Several designs of one owner, a few at a time per trip. */
export async function deleteManyProjectRows(db: D1Database, ownerId: string, projectIds: readonly string[]): Promise<void> {
  for (const slice of slices(projectIds, 10)) await db.batch(slice.flatMap((id) => projectDeletes(db, ownerId, id)));
}

export type MediaRow = { readonly hash: string; readonly kind: string; readonly type: string; readonly bytes: number };

export async function getMedia(db: D1Database, ownerId: string, hash: string): Promise<MediaRow | null> {
  return db.prepare('SELECT hash, kind, type, bytes FROM cloud_media WHERE owner_id = ? AND hash = ?').bind(ownerId, hash).first<MediaRow>();
}

export async function recordMedia(db: D1Database, ownerId: string, row: MediaRow, now: number): Promise<void> {
  await db
    .prepare('INSERT INTO cloud_media (owner_id, hash, kind, type, bytes, created_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (owner_id, hash) DO NOTHING')
    .bind(ownerId, row.hash, row.kind, row.type, row.bytes, now).run();
}

/** Bytes stored by these accounts: their media, every version kept and their designs' pictures (D-221). */
export async function usedBytes(db: D1Database, ownerIds: readonly string[]): Promise<number> {
  if (ownerIds.length === 0) return 0;
  const marks = ownerIds.map(() => '?').join(', ');
  const row = await db
    .prepare(`SELECT (SELECT COALESCE(SUM(bytes), 0) FROM cloud_media WHERE owner_id IN (${marks}))
                   + (SELECT COALESCE(SUM(size), 0) FROM cloud_version WHERE owner_id IN (${marks}))
                   + (SELECT COALESCE(SUM(picture_bytes), 0) FROM cloud_project WHERE owner_id IN (${marks}))
                   + (SELECT COALESCE(SUM(bytes), 0) FROM attachment WHERE uploader_id IN (${marks}) AND deleted_at IS NULL) AS used`)
    .bind(...ownerIds, ...ownerIds, ...ownerIds, ...ownerIds).first<{ used: number }>();
  return row?.used ?? 0;
}

/**
 * Deletes media no version refers to, older than `graceMs`, from R2 and D1,
 * and abandons large uploads left unfinished. Returns the bytes freed.
 */
export async function sweepOrphans(db: D1Database, bucket: R2Bucket, ownerId: string, now: number, graceMs = ORPHAN_GRACE_MS): Promise<number> {
  const { results } = await db
    .prepare(`SELECT hash, bytes FROM cloud_media m WHERE owner_id = ? AND created_at <= ? AND NOT EXISTS (
                SELECT 1 FROM cloud_version_media v WHERE v.owner_id = m.owner_id AND v.hash = m.hash)`)
    .bind(ownerId, now - graceMs).all<{ hash: string; bytes: number }>();
  let freed = 0;
  for (let i = 0; i < results.length; i += 500) {
    const chunk = results.slice(i, i + 500);
    await bucket.delete(chunk.map((row) => mediaKey(ownerId, row.hash)));
    const hashes = slices(chunk.map((row) => row.hash));
    await db.batch(hashes.map((slice) => db.prepare(`DELETE FROM cloud_media WHERE owner_id = ? AND hash IN (${marks(slice.length)})`).bind(ownerId, ...slice)));
    for (const row of chunk) freed += row.bytes;
  }
  const stale = await db
    .prepare('SELECT id, hash, r2_upload_id FROM cloud_upload WHERE owner_id = ? AND created_at <= ?')
    .bind(ownerId, now - UPLOAD_GRACE_MS).all<{ id: string; hash: string; r2_upload_id: string }>();
  for (const upload of stale.results) {
    await abandonUpload(db, bucket, ownerId, upload);
  }
  return freed;
}

export async function abandonUpload(db: D1Database, bucket: R2Bucket, ownerId: string, upload: { id: string; hash: string; r2_upload_id: string }): Promise<void> {
  try {
    await bucket.resumeMultipartUpload(mediaKey(ownerId, upload.hash), upload.r2_upload_id).abort();
  } catch {
    // Already completed or gone: nothing left to abort.
  }
  await db.prepare('DELETE FROM cloud_upload WHERE owner_id = ? AND id = ?').bind(ownerId, upload.id).run();
}

export type DeletedCloud = { readonly projects: number; readonly media: number; readonly bytes: number };

/** Everything the account keeps online, rows and objects, for deleting the account. */
export async function deleteEverything(db: D1Database, bucket: R2Bucket | undefined, ownerId: string): Promise<DeletedCloud> {
  const bytes = await usedBytes(db, [ownerId]);
  const projects = await db.prepare('SELECT COUNT(*) AS n FROM cloud_project WHERE owner_id = ?').bind(ownerId).first<{ n: number }>();
  const { results: media } = await db.prepare('SELECT hash FROM cloud_media WHERE owner_id = ?').bind(ownerId).all<{ hash: string }>();
  const { results: uploads } = await db.prepare('SELECT id, hash, r2_upload_id FROM cloud_upload WHERE owner_id = ?').bind(ownerId)
    .all<{ id: string; hash: string; r2_upload_id: string }>();
  if (bucket !== undefined) {
    await deleteAllPictures(db, bucket, ownerId);
    for (let i = 0; i < media.length; i += 500) {
      await bucket.delete(media.slice(i, i + 500).map((row) => mediaKey(ownerId, row.hash)));
    }
    for (const upload of uploads) await abandonUpload(db, bucket, ownerId, upload);
  }
  for (const table of ['cloud_version_media', 'cloud_version', 'cloud_project', 'cloud_media', 'cloud_upload']) {
    await db.prepare(`DELETE FROM ${table} WHERE owner_id = ?`).bind(ownerId).run();
  }
  // Team designs (D-202): the account's shared designs and their comments, and its mentions.
  // Its comments on other people's designs stay, under "Someone who left the team".
  await db.prepare('DELETE FROM team_design WHERE project_owner_id = ?').bind(ownerId).run();
  await db.prepare('DELETE FROM design_comment_mention WHERE user_id = ? OR comment_id IN (SELECT id FROM design_comment WHERE project_owner_id = ?)').bind(ownerId, ownerId).run();
  await db.prepare('DELETE FROM design_comment WHERE project_owner_id = ?').bind(ownerId).run();
  // Folders (D-224): the account's own, its designs' places in any folder, and the team's if it owns one.
  await db.prepare("DELETE FROM design_folder_item WHERE project_owner_id = ? OR folder_id IN (SELECT id FROM design_folder WHERE owner_id = ?)").bind(ownerId, ownerId).run();
  await db.prepare('DELETE FROM design_folder WHERE owner_id = ?').bind(ownerId).run();
  return { projects: projects?.n ?? 0, media: media.length, bytes };
}

export type TrimPlan = {
  /** The projects the trim keeps, newest first. */
  readonly kept: readonly CloudProjectSummary[];
  /** The projects the trim deletes, newest first. */
  readonly removed: readonly CloudProjectSummary[];
};

/**
 * The owner's rule for a lapsed trial or plan (D-189, D-195), worked out
 * without deleting anything: keep the most recently changed projects that fit
 * in `keepBytes` (their versions and the media they use, each file counted
 * once), and once one does not fit, that one and every older one go. Nothing
 * is removed when everything already fits. `deleteAbove` below deletes what
 * this says, and the storage panel (server/cloud/storage.ts, D-223) shows it
 * in advance, so the two can never disagree.
 */
export async function planTrim(db: D1Database, userId: string, keepBytes: number): Promise<TrimPlan> {
  // Designs in the Bin (D-220) go first: they were on their way out anyway. The sort is stable, so each group keeps its order.
  const { results: binned } = await db.prepare('SELECT id FROM cloud_project WHERE owner_id = ? AND binned_at IS NOT NULL').bind(userId).all<{ id: string }>();
  const inBin = new Set(binned.map((row) => row.id));
  const projects = (await listProjects(db, userId)).sort((a, b) => Number(inBin.has(a.id)) - Number(inBin.has(b.id)));
  if (await usedBytes(db, [userId]) <= keepBytes) return { kept: projects, removed: [] };
  const kept: CloudProjectSummary[] = [];
  const removed: CloudProjectSummary[] = [];
  const keptHashes = new Set<string>();
  let total = 0;
  let full = false;
  // Each design's versions, media and picture: three queries for the whole account, not three a design.
  const [versionRows, mediaRows, pictureRows] = await Promise.all([
    db.prepare('SELECT project_id, COALESCE(SUM(size), 0) AS size FROM cloud_version WHERE owner_id = ? GROUP BY project_id').bind(userId).all<{ project_id: string; size: number }>(),
    db.prepare('SELECT DISTINCT v.project_id, v.hash, m.bytes FROM cloud_version_media v JOIN cloud_media m ON m.owner_id = v.owner_id AND m.hash = v.hash WHERE v.owner_id = ?')
      .bind(userId).all<{ project_id: string; hash: string; bytes: number }>(),
    db.prepare('SELECT id, picture_bytes FROM cloud_project WHERE owner_id = ?').bind(userId).all<{ id: string; picture_bytes: number | null }>(),
  ]);
  const versionSize = new Map(versionRows.results.map((row) => [row.project_id, row.size]));
  const pictureSize = new Map(pictureRows.results.map((row) => [row.id, row.picture_bytes ?? 0]));
  const mediaOf = new Map<string, { hash: string; bytes: number }[]>();
  for (const row of mediaRows.results) mediaOf.set(row.project_id, [...(mediaOf.get(row.project_id) ?? []), row]);
  for (const project of projects) {
    if (full) { removed.push(project); continue; }
    const hashes = mediaOf.get(project.id) ?? [];
    // Its picture counts too (D-221), as it does towards the account's storage.
    const extra = (versionSize.get(project.id) ?? 0) + (pictureSize.get(project.id) ?? 0) + hashes.filter((h) => !keptHashes.has(h.hash)).reduce((sum, h) => sum + h.bytes, 0);
    if (total + extra <= keepBytes) {
      total += extra;
      for (const h of hashes) keptHashes.add(h.hash);
      kept.push(project);
    } else {
      full = true;
      removed.push(project);
    }
  }
  return { kept, removed };
}

/**
 * The plans' daily job's view of cloud storage (server/plans/storage.ts),
 * now that it exists. `deleteAbove` deletes what `planTrim` says: it keeps
 * the most recently changed projects that fit in `keepBytes` (their versions
 * and media), and deletes the rest, oldest first, as the owner's rule for
 * lapsed trials and plans says.
 */
export function r2CloudStorage(db: D1Database, bucket: R2Bucket, clock: () => number = Date.now): CloudStorage {
  return {
    usedBytes: (userId) => usedBytes(db, [userId]),
    deleteAbove: async (userId, keepBytes) => {
      const before = await usedBytes(db, [userId]);
      if (before <= keepBytes) return { deletedBytes: 0 };
      const { removed } = await planTrim(db, userId, keepBytes);
      const ids = [...removed].reverse().map((project) => project.id);
      await deleteManyProjectRows(db, userId, ids);
      // Their pictures go with them (D-221).
      await deletePictures(bucket, userId, ids);
      await sweepOrphans(db, bucket, userId, clock(), 0);
      const after = await usedBytes(db, [userId]);
      return { deletedBytes: Math.max(0, before - after) };
    },
  };
}
