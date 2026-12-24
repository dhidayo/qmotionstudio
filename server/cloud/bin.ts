import { BIN_KEEP_DAYS, BIN_KEEP_MS, purgeAt, type CloudBinnedDesign } from '../../src/cloud/binRules';
import { recordAudit, recordAudits } from '../audit';
import type { D1Database, R2Bucket } from '../env';
import { API_LIMITS, type ApiLimit } from '../rateLimit';
import { deletePictures } from './pictures';
import { deleteManyProjectRows, sweepOrphans } from './store';

/**
 * The account's Bin (D-220). A design moved to the Bin keeps its rows,
 * versions and media, so it still counts towards the account's storage, but
 * the account's list leaves it out and it cannot be opened, saved or shared
 * until it is restored. Binning stops sharing it with the team, and the team
 * it was shared with is noted so the owner can be told. The daily job deletes
 * it for good 30 days after it was binned, with the media no other design
 * needs.
 *
 *   GET    /api/cloud/bin                       the designs in the Bin, newest binned first
 *   POST   /api/cloud/bin/empty                 delete every design in the Bin for good
 *   POST   /api/cloud/projects/:id/bin          move a design to the Bin (and stop sharing it)
 *   POST   /api/cloud/projects/:id/bin/restore  take it out again, exactly as it was
 *
 * Deleting one design for good is the existing `DELETE /api/cloud/projects/:id`.
 *
 * Every route is for the signed-in account's own designs only (never under
 * /team), and every query is keyed by the owner first. Changes need the
 * site's Origin, as every other change (server/cloud/routes.ts).
 */

/** The part of a cloud call the Bin needs: the routes' own call has all of it. */
export type BinCall = {
  readonly deps: { readonly db: D1Database; readonly now: number; readonly ip: string | null };
  readonly userId: string;
  readonly bucket: R2Bucket;
  readonly params: readonly string[];
};

type BinRoute = {
  readonly method: string;
  readonly pattern: RegExp;
  readonly limit: ApiLimit;
  readonly handler: (call: BinCall) => Promise<Response>;
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
}

const refuse = (status: number, code: string, message: string, extra: Record<string, unknown> = {}): Response => json({ code, message, ...extra }, status);

const notFound = (): Response => refuse(404, 'NOT_FOUND', 'That is not in your account.');

type BinRow = { binned_at: number | null; bin_unshared_team: string | null };

async function binState(db: D1Database, ownerId: string, id: string): Promise<BinRow | null> {
  return db.prepare('SELECT binned_at, bin_unshared_team FROM cloud_project WHERE owner_id = ? AND id = ?').bind(ownerId, id).first<BinRow>();
}

/* ── The routes ─────────────────────────────────────────────────────────── */

type ListedRow = { id: string; name: string; binned_at: number; updated_at: number; bin_unshared_team: string | null; size: number };

/** The account's binned designs, newest binned first. */
export async function listBin(db: D1Database, ownerId: string): Promise<CloudBinnedDesign[]> {
  // Its size: every version's document, and the media no other design of the account refers to.
  const { results } = await db
    .prepare(`SELECT p.id, p.name, p.binned_at, p.updated_at, p.bin_unshared_team,
                     (SELECT COALESCE(SUM(v.size), 0) FROM cloud_version v WHERE v.owner_id = p.owner_id AND v.project_id = p.id)
                   + (SELECT COALESCE(SUM(m.bytes), 0) FROM cloud_media m
                       WHERE m.owner_id = p.owner_id
                         AND EXISTS (SELECT 1 FROM cloud_version_media a WHERE a.owner_id = m.owner_id AND a.hash = m.hash AND a.project_id = p.id)
                         AND NOT EXISTS (SELECT 1 FROM cloud_version_media b WHERE b.owner_id = m.owner_id AND b.hash = m.hash AND b.project_id != p.id)) AS size
                FROM cloud_project p
               WHERE p.owner_id = ? AND p.binned_at IS NOT NULL
               ORDER BY p.binned_at DESC`)
    .bind(ownerId).all<ListedRow>();
  return results.map((row) => ({
    id: row.id, name: row.name, binnedAt: row.binned_at, purgeAt: purgeAt(row.binned_at), updatedAt: row.updated_at,
    size: row.size, wasShared: row.bin_unshared_team !== null,
  }));
}

/** The ids of the account's binned designs. */
export async function binnedIds(db: D1Database, ownerId: string): Promise<Set<string>> {
  const { results } = await db.prepare('SELECT id FROM cloud_project WHERE owner_id = ? AND binned_at IS NOT NULL').bind(ownerId).all<{ id: string }>();
  return new Set(results.map((row) => row.id));
}

const list = async (call: BinCall): Promise<Response> => json({ designs: await listBin(call.deps.db, call.userId), keepDays: BIN_KEEP_DAYS });

const moveToBin = async (call: BinCall): Promise<Response> => {
  const [id = ''] = call.params;
  const { db, now } = call.deps;
  const state = await binState(db, call.userId, id);
  if (state === null) return notFound();
  // Already there (another device, or a second press): the same answer, nothing changes.
  if (state.binned_at !== null) {
    return json({ ok: true, binnedAt: state.binned_at, purgeAt: purgeAt(state.binned_at), unshared: state.bin_unshared_team !== null });
  }
  const shared = await db.prepare('SELECT team_owner_id FROM team_design WHERE project_owner_id = ? AND project_id = ?')
    .bind(call.userId, id).first<{ team_owner_id: string }>();
  const moved = await db.prepare('UPDATE cloud_project SET binned_at = ?, bin_unshared_team = ? WHERE owner_id = ? AND id = ? AND binned_at IS NULL')
    .bind(now, shared?.team_owner_id ?? null, call.userId, id).run();
  if (moved.meta.changes !== 1) {
    // Binned at the same moment by another request: answer with what is there now.
    const after = await binState(db, call.userId, id);
    if (after?.binned_at == null) return notFound();
    return json({ ok: true, binnedAt: after.binned_at, purgeAt: purgeAt(after.binned_at), unshared: after.bin_unshared_team !== null });
  }
  // A shared design stops being shared: the team no longer sees it, its comments stay with it for a restore.
  if (shared !== null) {
    await db.prepare('DELETE FROM team_design WHERE project_owner_id = ? AND project_id = ?').bind(call.userId, id).run();
    await recordAudit(db, {
      action: 'team.design.unshared', actorId: call.userId, targetType: 'cloud_project', targetId: id,
      detail: { team: shared.team_owner_id, reason: 'bin' }, ip: call.deps.ip,
    }, now);
  }
  await recordAudit(db, { action: 'cloud.project.binned', actorId: call.userId, targetType: 'cloud_project', targetId: id, ip: call.deps.ip }, now);
  return json({ ok: true, binnedAt: now, purgeAt: purgeAt(now), unshared: shared !== null });
};

const restoreFromBin = async (call: BinCall): Promise<Response> => {
  const [id = ''] = call.params;
  const { db, now } = call.deps;
  const state = await binState(db, call.userId, id);
  if (state === null) return notFound();
  if (state.binned_at === null) return json({ ok: true, wasShared: false });
  // Back exactly as it was: its name, versions and place in the list (by when it was last changed) are untouched.
  await db.prepare('UPDATE cloud_project SET binned_at = NULL, bin_unshared_team = NULL WHERE owner_id = ? AND id = ?').bind(call.userId, id).run();
  await recordAudit(db, { action: 'cloud.project.restored', actorId: call.userId, targetType: 'cloud_project', targetId: id, ip: call.deps.ip }, now);
  return json({ ok: true, wasShared: state.bin_unshared_team !== null });
};

const emptyBin = async (call: BinCall): Promise<Response> => {
  const { db, now } = call.deps;
  const ids = [...await binnedIds(db, call.userId)];
  await deleteManyProjectRows(db, call.userId, ids);
  // Their small pictures go with them, as on Delete forever (D-221, D-232).
  await deletePictures(call.bucket, call.userId, ids);
  const freed = ids.length === 0 ? 0 : await sweepOrphans(db, call.bucket, call.userId, now, 0);
  if (ids.length > 0) {
    await recordAudit(db, { action: 'cloud.bin.emptied', actorId: call.userId, targetType: 'user', targetId: call.userId, detail: { designs: ids.length, freedBytes: freed }, ip: call.deps.ip }, now);
  }
  return json({ ok: true, deleted: ids.length, freedBytes: freed });
};

const PROJECT = '^/projects/([A-Za-z0-9_-]{1,64})';

/** Added to the cloud API's routes (server/cloud/routes.ts); never reached under /team. */
export const BIN_ROUTES: readonly BinRoute[] = [
  { method: 'GET', pattern: /^\/bin$/, limit: API_LIMITS.cloudRead, handler: list },
  { method: 'POST', pattern: /^\/bin\/empty$/, limit: API_LIMITS.cloudWrite, handler: emptyBin },
  { method: 'POST', pattern: new RegExp(`${PROJECT}/bin$`), limit: API_LIMITS.cloudWrite, handler: moveToBin },
  { method: 'POST', pattern: new RegExp(`${PROJECT}/bin/restore$`), limit: API_LIMITS.cloudWrite, handler: restoreFromBin },
];

/* ── Keeping binned designs shut ────────────────────────────────────────── */

/** A design's own routes: the design, its versions, sharing and comments; never its Bin routes. */
const DESIGN_PATH = /^\/projects\/([A-Za-z0-9_-]{1,64})(\/(?!bin(?:\/|$)).*)?$/;

/**
 * The refusal for a route about a binned design in `space`, or null when
 * the route may go ahead. A binned design cannot be opened, saved (so a
 * device that has not heard yet never brings it back), restored to an older
 * version, shared or commented on. Deleting it for good is allowed.
 */
export async function binnedRefusal(db: D1Database, space: string, method: string, path: string): Promise<Response | null> {
  const match = DESIGN_PATH.exec(path);
  if (match === null) return null;
  if (method === 'DELETE' && match[2] === undefined) return null;
  const state = await binState(db, space, match[1] ?? '');
  if (state?.binned_at == null) return null;
  return refuse(409, 'IN_BIN', 'This design is in the Bin. Restore it to open or change it.', { binnedAt: state.binned_at, purgeAt: purgeAt(state.binned_at) });
}

/* ── The daily job ──────────────────────────────────────────────────────── */

/** At most this many designs a run, so one day's job stays short; the rest go the next day. */
const PURGE_BATCH = 500;

export type BinPurge = { readonly designs: number; readonly freedBytes: number };

/**
 * Deletes for good every design binned 30 days ago or more, in every
 * account: its rows, versions, comments and picture, and then the media no remaining
 * version needs (the same sweep a deletion uses, with its usual grace, so a
 * file arriving for a save that is under way is never taken).
 */
export async function purgeBin(db: D1Database, bucket: R2Bucket, now: number): Promise<BinPurge> {
  const { results } = await db
    .prepare('SELECT owner_id, id FROM cloud_project WHERE binned_at IS NOT NULL AND binned_at <= ? ORDER BY binned_at LIMIT ?')
    .bind(now - BIN_KEEP_MS, PURGE_BATCH).all<{ owner_id: string; id: string }>();
  // By owner, each owner's designs in a few trips rather than several queries a design.
  const byOwner = new Map<string, string[]>();
  for (const row of results) byOwner.set(row.owner_id, [...(byOwner.get(row.owner_id) ?? []), row.id]);
  const owners = new Set(byOwner.keys());
  for (const [owner, ids] of byOwner) {
    await deleteManyProjectRows(db, owner, ids);
    await deletePictures(bucket, owner, ids);
  }
  await recordAudits(db, results.map((row) => ({ action: 'cloud.project.purged', actorId: null, targetType: 'cloud_project', targetId: row.id, detail: { owner: row.owner_id } })), now);
  let freedBytes = 0;
  for (const owner of owners) freedBytes += await sweepOrphans(db, bucket, owner, now);
  return { designs: results.length, freedBytes };
}
