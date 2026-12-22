import { sniffImage } from '../../src/account/profileRules';
import { CLOUD_PICTURE_MAX_BYTES, isCloudPictureType, lookOf } from '../../src/cloud/pictures';
import type { PlanId } from '../../src/plans/catalogue';
import type { D1Database, R2Bucket } from '../env';
import { cloudAccess, fits } from './access';
import { readCapped } from './routes';

/**
 * Design pictures in the account (D-221).
 *
 * Each design in the account may have one small picture, drawn by the studio
 * (src/persist/picture.ts) and kept in R2 at `p/<owner>/<project>`, apart
 * from the media's `m/<owner>/<hash>`. Its details are on the design's own
 * row (`cloud_project.picture_*`), so the list of designs says whether there
 * is one without asking R2.
 *
 *   PUT  /api/cloud/projects/:id/picture                     the owner only, from the studio
 *   GET  /api/cloud/projects/:id/picture                     the owner
 *   GET  /api/cloud/team/:owner/:project/picture             the team, only while it is shared with them
 *
 * A picture is at most `CLOUD_PICTURE_MAX_BYTES`, and must be a WebP, JPEG
 * or PNG by its own first bytes, whatever the request says. It counts
 * towards the account's storage. It is served privately: `private,
 * no-cache` with its SHA-256 as the ETag, so a browser keeps a copy for
 * itself but asks each time, and the server checks who is asking first,
 * every time. Nothing in between may keep it.
 *
 * It goes with the design, however the design goes: deleted by its owner
 * (server/cloud/routes.ts), trimmed by the plans' daily job
 * (server/cloud/store.ts `deleteAbove`), or with the whole account
 * (`deleteEverything`).
 */

export const pictureKey = (ownerId: string, projectId: string): string => `p/${ownerId}/${projectId}`;

/** What a picture route needs of cloud save's call (server/cloud/routes.ts `Call`). */
export type PictureCall = {
  readonly request: Request;
  readonly deps: { readonly db: D1Database; readonly now: number };
  readonly userId: string;
  readonly paidPlan: PlanId;
  readonly bucket: R2Bucket;
  readonly params: readonly string[];
  /** Whose space: the caller's own, or a team design's sharer's. */
  readonly space: string;
  /** Set when reached through /team/:owner/:project, which has already checked the team. */
  readonly team: { readonly projectId: string } | null;
};

const answer = (status: number, code: string, message: string): Response => new Response(JSON.stringify({ code, message }), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
});

const notFound = (): Response => answer(404, 'NOT_FOUND', 'There is no picture here.');

type PictureRow = { picture_hash: string | null; picture_type: string | null; picture_bytes: number };

async function pictureRow(db: D1Database, ownerId: string, projectId: string): Promise<PictureRow | null> {
  return db.prepare('SELECT picture_hash, picture_type, picture_bytes FROM cloud_project WHERE owner_id = ? AND id = ?')
    .bind(ownerId, projectId).first<PictureRow>();
}

/** After a save that became current: the design's kind and shape, from its document. */
export async function recordLook(db: D1Database, ownerId: string, projectId: string, project: unknown): Promise<void> {
  const look = lookOf(project);
  await db.prepare('UPDATE cloud_project SET mode = ?, aspect = ? WHERE owner_id = ? AND id = ?')
    .bind(look.mode, look.aspect, ownerId, projectId).run();
}

/** Deletes these designs' pictures from R2. A design with none costs nothing: R2 ignores a key that is not there. */
export async function deletePictures(bucket: R2Bucket, ownerId: string, projectIds: readonly string[]): Promise<void> {
  for (let i = 0; i < projectIds.length; i += 500) {
    await bucket.delete(projectIds.slice(i, i + 500).map((id) => pictureKey(ownerId, id)));
  }
}

/** Every picture the account has, for deleting the account: read before its rows go. */
export async function deleteAllPictures(db: D1Database, bucket: R2Bucket, ownerId: string): Promise<void> {
  const { results } = await db.prepare('SELECT id FROM cloud_project WHERE owner_id = ?').bind(ownerId).all<{ id: string }>();
  await deletePictures(bucket, ownerId, results.map((row) => row.id));
}

async function sha256(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** The owner sends their design's picture. The same picture again changes nothing. */
export async function putPicture(call: PictureCall): Promise<Response> {
  const id = call.params[0] ?? '';
  const { db, now } = call.deps;
  const row = await pictureRow(db, call.userId, id);
  if (row === null) return answer(404, 'NOT_FOUND', 'Save this design to your account first.');
  const declared = (call.request.headers.get('Content-Type') ?? '').toLowerCase().split(';')[0]?.trim() ?? '';
  if (!isCloudPictureType(declared)) return answer(415, 'UNSUPPORTED_MEDIA', 'A design’s picture is a WebP, JPEG or PNG.');
  const bytes = await readCapped(call.request, CLOUD_PICTURE_MAX_BYTES);
  if (bytes === null) return answer(413, 'TOO_LARGE', 'That picture is too large.');
  if (bytes.byteLength === 0 || sniffImage(bytes) !== declared) return answer(415, 'UNSUPPORTED_MEDIA', 'That file is not the picture it says it is.');
  const hash = await sha256(bytes);
  if (row.picture_hash === hash) return new Response(JSON.stringify({ ok: true, picture: hash, changed: false }), { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
  const access = await cloudAccess(db, { id: call.userId, paidPlan: call.paidPlan }, now);
  if (!fits(access, Math.max(0, bytes.byteLength - row.picture_bytes))) return answer(413, 'STORAGE_FULL', 'Your account’s storage is full.');
  const key = pictureKey(call.userId, id);
  await call.bucket.put(key, bytes, { httpMetadata: { contentType: declared } });
  const kept = await db.prepare('UPDATE cloud_project SET picture_hash = ?, picture_type = ?, picture_bytes = ?, picture_at = ? WHERE owner_id = ? AND id = ?')
    .bind(hash, declared, bytes.byteLength, now, call.userId, id).run();
  // Deleted while the picture was on its way: it goes too.
  if (kept.meta.changes !== 1) {
    await call.bucket.delete(key);
    return answer(404, 'NOT_FOUND', 'Save this design to your account first.');
  }
  return new Response(JSON.stringify({ ok: true, picture: hash, changed: true }), { status: 201, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
}

/** True when the browser's copy (If-None-Match) is this ETag. */
function browserHas(request: Request, etag: string): boolean {
  const asked = request.headers.get('If-None-Match');
  if (asked === null) return false;
  return asked.split(',').map((tag) => tag.trim().replace(/^W\//, '')).includes(etag);
}

/**
 * The picture, to its owner or, through /team, to the team it is shared
 * with (the routes have checked that by then). Anyone else is told there is
 * nothing here, exactly as for a design with no picture.
 */
export async function readPicture(call: PictureCall): Promise<Response> {
  const id = call.team?.projectId ?? call.params[0] ?? '';
  const row = await pictureRow(call.deps.db, call.space, id);
  if (row?.picture_hash === null || row?.picture_hash === undefined || row.picture_type === null || !isCloudPictureType(row.picture_type)) return notFound();
  const etag = `"${row.picture_hash}"`;
  const headers: Record<string, string> = {
    // This browser may keep it, for this account's pages only, and asks each time: the answer is checked here first.
    'Cache-Control': 'private, no-cache',
    ETag: etag,
    Vary: 'Cookie',
    'X-Content-Type-Options': 'nosniff',
    'Content-Disposition': 'inline',
  };
  if (browserHas(call.request, etag)) return new Response(null, { status: 304, headers });
  const object = await call.bucket.get(pictureKey(call.space, id));
  if (object === null) return notFound();
  return new Response(object.body, { status: 200, headers: { ...headers, 'Content-Type': row.picture_type, 'Content-Length': String(object.size) } });
}
