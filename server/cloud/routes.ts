import {
  CLOUD_API, CLOUD_MAX_DOCUMENT_BYTES, CLOUD_PART_BYTES, HASH_PATTERN, PROJECT_ID_PATTERN, isMediaKind, mediaAllowed,
  type CloudMediaRef,
} from '../../src/cloud/rules';
import { designLink } from '../../src/cloud/teamDesigns';
import { effectivePlan } from '../../src/entitlements/plan';
import type { PlanId } from '../../src/plans/catalogue';
import { recordAudit } from '../audit';
import type { Email } from '../plans/emails';
import { designMentionEmail } from '../orders/emails';
import type { AppConfig } from '../config';
import type { D1Database, R2Bucket, R2UploadedPart } from '../env';
import { API_LIMITS, takeApiAllowance, type ApiLimit } from '../rateLimit';
import { cloudAccess, fits, type CloudAccess } from './access';
import { BIN_ROUTES, binnedIds, binnedRefusal } from './bin';
import { storageReport } from './storage';
import { deletePictures, putPicture, readPicture, recordLook } from './pictures';
import {
  abandonUpload, deleteProjectRows, getMedia, getProject, getVersion, listProjects, listVersions, mediaKey, recordMedia,
  saveVersion, storedHashes, sweepOrphans, trimVersions,
} from './store';
import { carryStars, starDesign, unstarDesign, withStars } from './library';
import {
  createComment, deleteComment, editComment, emailText, listComments, markRead, mentionsOf, refusalFor, resolveThread, shareDesign,
  teamDesigns, teamSpace, unshareDesign, type Notify, type TeamNeed, type TeamSpace,
} from './team';

/**
 * Cloud save's API (D-195). Every route needs a signed-in session, and every
 * row and object is looked up by the account's id first, so an id from the
 * browser can only ever name something of its own.
 *
 *   GET    /api/cloud/usage                                   bytes stored, the allowance, versions kept
 *   GET    /api/cloud/storage                                 the storage panel: largest designs, designs at risk (D-223)
 *   GET    /api/cloud/projects                                the account's projects
 *   GET    /api/cloud/projects/:id[?version=n]                a project's document, current or a version
 *   PUT    /api/cloud/projects/:id                            save (with the version last seen)
 *   DELETE /api/cloud/projects/:id                            delete it, its versions and media no other uses
 *   POST, DELETE /api/cloud/projects/:id/star, POST /stars     star designs (D-219, ./library.ts)
 *   GET    /api/cloud/projects/:id/versions                   its versions, newest first
 *   GET, POST /api/cloud/bin…, POST …/projects/:id/bin…        the Bin (D-220, ./bin.ts)
 *   GET, PUT /api/cloud/projects/:id/picture                  its small picture (D-221, ./pictures.ts); sending it, the owner only
 *   POST   /api/cloud/projects/:id/versions/:v/restore        make a version current again (as a new version)
 *   HEAD   /api/cloud/media/:hash                             whether the account has this file
 *   GET    /api/cloud/media/:hash                             the file
 *   PUT    /api/cloud/media/:hash                             a file up to 8 MB, in one request
 *   POST   /api/cloud/media/:hash/uploads                     start a larger one in parts
 *   PUT    /api/cloud/media/:hash/uploads/:upload/:part       one part
 *   POST   /api/cloud/media/:hash/uploads/:upload/complete    finish it
 *   DELETE /api/cloud/media/:hash/uploads/:upload             give it up
 *
 * Team designs and comments (D-202):
 *
 *   POST   /api/cloud/projects/:id/share                      share one of your projects with your team
 *   DELETE /api/cloud/projects/:id/share                      stop sharing it
 *   GET    /api/cloud/team                                    your team, your role and the designs shared with it
 *   GET    /api/cloud/mentions                                your latest mentions, and how many are unread
 *   /api/cloud/team/:owner/:project…                         a team design in its sharer's space:
 *          GET, PUT                                           read it (?version=n), save it (editors)
 *          GET  …/versions, POST …/versions/:v/restore        its versions, restore one (editors)
 *          GET  …/picture                                     its picture, while it is shared (D-221)
 *          DELETE …/share                                     stop sharing (the sharer, the owner, admins)
 *          HEAD, GET, PUT …/media/:hash and …/uploads…        its media; adding needs an editor
 *          GET, POST …/comments                               the comments; a new one or a reply
 *          PATCH, DELETE …/comments/:id                       change one (its author), delete one
 *          POST …/comments/:id/resolve, …/reopen              resolve or reopen a thread
 *          POST …/comments/read                               mark mentions in these comments read
 *
 * Under /team the space is the sharer's, and the caller must be the sharer
 * or on the team it is shared with now, with the role the route needs
 * (`can()`, src/orders/teamRoles.ts). A viewer's save is refused here
 * whatever the studio does. Once the team's licence ends, team designs stay
 * readable and nothing in them can be changed; the sharer keeps their own.
 *
 * Changes must come from the site itself (its Origin), as JSON where they
 * carry JSON. Saving keeps both sides of a conflict: the newer save stays
 * current and this one is kept as a version, and the answer says so.
 */

export type CloudDeps = {
  readonly db: D1Database;
  readonly bucket: R2Bucket | undefined;
  readonly config: AppConfig;
  readonly now: number;
  readonly ip: string | null;
  /** The signed-in account and its paid plan, or null. */
  readonly account: () => Promise<{ readonly id: string; readonly paidPlan: PlanId } | null>;
  /** Sends an email in the background (D-202's mentions); never awaited by the answer. */
  readonly send?: (to: string, email: Email) => void;
};

function json(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra } });
}

const refuse = (status: number, code: string, message: string, extra: Record<string, unknown> = {}): Response => json({ code, message, ...extra }, status);

type Call = {
  readonly request: Request;
  readonly deps: CloudDeps;
  /** Who is asking. */
  readonly userId: string;
  readonly paidPlan: PlanId;
  readonly bucket: R2Bucket;
  readonly params: readonly string[];
  /** Whose rows and media this call reads and writes: the caller's own, or a team design's sharer (D-202). */
  readonly space: string;
  readonly spacePlan: PlanId;
  /** Reached through /team/:owner/:project, or null for the caller's own space. */
  readonly team: TeamSpace | null;
};

type Handler = (call: Call) => Promise<Response>;

/**
 * `team`: what the route needs when reached under /team/:owner/:project
 * (D-202), or absent when it is for the caller's own space only. `teamOnly`:
 * a route with no meaning outside a team design (comments).
 */
type Route = {
  readonly method: string;
  readonly pattern: RegExp;
  readonly limit: ApiLimit;
  readonly handler: Handler;
  readonly body?: 'json' | 'bytes';
  readonly team?: TeamNeed;
  readonly teamOnly?: boolean;
};

const ID = '([A-Za-z0-9_-]{1,64})';
const HASH = '([0-9a-f]{64})';

function fromSite(request: Request, config: AppConfig, body: Route['body']): boolean {
  const origin = request.headers.get('Origin');
  if (origin === null || !config.origins.includes(origin)) return false;
  if (body === 'json') return (request.headers.get('Content-Type') ?? '').toLowerCase().startsWith('application/json');
  return true;
}

async function jsonBody(request: Request, max: number): Promise<Record<string, unknown> | null> {
  const bytes = await readCapped(request, max);
  if (bytes === null) return null;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as unknown;
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

/** The body, read as it streams in and given up the moment it passes `max`, whatever Content-Length said. */
export async function readCapped(request: Pick<Request, 'headers' | 'body'>, max: number): Promise<Uint8Array<ArrayBuffer> | null> {
  const declared = Number(request.headers.get('Content-Length') ?? NaN);
  if (Number.isFinite(declared) && declared > max) return null;
  if (request.body === null) return new Uint8Array(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) { out.set(chunk, at); at += chunk.byteLength; }
  return out;
}

async function sha256(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** The space's allowance: a team design's media and versions count against its sharer's (D-202). */
async function access(call: Call): Promise<CloudAccess> {
  return cloudAccess(call.deps.db, { id: call.space, paidPlan: call.spacePlan }, call.deps.now);
}

const storageFull = (a: CloudAccess): Response => refuse(
  413, 'STORAGE_FULL', 'Your account’s storage is full. Delete projects you no longer need, or move to a plan with more room.',
  { usedBytes: a.usedBytes, limitBytes: a.limitBytes },
);

const notFound = (): Response => refuse(404, 'NOT_FOUND', 'That is not in your account.');

/** The design the call is about: under /team, the one in the address; otherwise the id in the path. */
const projectOf = (call: Call): string => call.team?.projectId ?? call.params[0] ?? '';

/* ── Usage and projects ─────────────────────────────────────────────────── */

const usage: Handler = async (call) => {
  const a = await access(call);
  return json({ usedBytes: a.usedBytes, limitBytes: a.limitBytes, canUpload: a.canUpload, canRead: a.canRead, versionsKept: a.versionsKept });
};

/** The storage panel (D-223): read-only, the caller's own space only. */
const storage: Handler = async (call) => json(await storageReport(call.deps.db, { id: call.userId, paidPlan: call.paidPlan }, call.deps.now));

// Designs in the Bin (D-220) are listed by GET /bin instead; each listed design carries its star (D-219, ./library.ts).
const projects: Handler = async (call) => {
  const binned = await binnedIds(call.deps.db, call.space);
  const listed = (await listProjects(call.deps.db, call.space)).filter((p) => !binned.has(p.id));
  return json({ projects: await withStars(call.deps.db, call.space, listed) });
};

const readProject: Handler = async (call) => {
  const [id = ''] = call.params;
  const project = await getProject(call.deps.db, call.space, id);
  if (project === null) return notFound();
  const a = await access(call);
  if (!a.canRead) return refuse(403, 'READ_STOPPED', 'Your plan has ended and your files are over its allowance. Order a plan to open them again.');
  const asked = new URL(call.request.url).searchParams.get('version');
  const number = asked === null ? project.currentVersion : Number(asked);
  if (!Number.isInteger(number) || number < 1) return refuse(400, 'BAD_REQUEST', 'Ask for a version by its number.');
  const version = await getVersion(call.deps.db, call.space, id, number);
  if (version === null) return notFound();
  return json({
    id, name: version.name, version: version.version, currentVersion: project.currentVersion, createdAt: version.createdAt,
    kind: version.kind, document: JSON.parse(version.document) as unknown,
  });
};

type ParsedSave = { readonly baseVersion: number | null; readonly name: string; readonly schemaVersion: number; readonly project: Record<string, unknown>; readonly media: CloudMediaRef[] };

function parseSave(id: string, body: Record<string, unknown>): ParsedSave | string {
  const base = body['baseVersion'];
  if (base !== null && base !== undefined && !(Number.isInteger(base) && (base as number) >= 1)) return 'baseVersion must be a version number or null.';
  const schema = body['schemaVersion'];
  if (!Number.isInteger(schema) || (schema as number) < 1) return 'schemaVersion must be a number.';
  const project = body['project'];
  if (typeof project !== 'object' || project === null || Array.isArray(project)) return 'Send the project.';
  const p = project as Record<string, unknown>;
  if (p['id'] !== id) return 'The project’s id does not match the address.';
  const rawName = typeof p['name'] === 'string' ? p['name'].trim().slice(0, 200) : '';
  const list = body['media'];
  if (!Array.isArray(list) || list.length > 1000) return 'Send the media as a list.';
  const media: CloudMediaRef[] = [];
  for (const item of list as unknown[]) {
    if (typeof item !== 'object' || item === null) return 'Each media entry must be an object.';
    const m = item as Record<string, unknown>;
    if (typeof m['id'] !== 'string' || m['id'].length === 0 || m['id'].length > 128) return 'A media entry has no id.';
    if (typeof m['hash'] !== 'string' || !HASH_PATTERN.test(m['hash'])) return 'A media entry has no SHA-256.';
    if (!isMediaKind(m['kind'])) return 'A media entry has no kind.';
    if (typeof m['type'] !== 'string' || m['type'].length > 100) return 'A media entry has no type.';
    media.push({ id: m['id'], hash: m['hash'], kind: m['kind'], name: typeof m['name'] === 'string' ? m['name'].slice(0, 256) : '', type: m['type'] });
  }
  return { baseVersion: base === undefined ? null : base as number | null, name: rawName === '' ? 'Untitled design' : rawName, schemaVersion: schema as number, project: p, media };
}

const putProject: Handler = async (call) => {
  const [id = ''] = call.params;
  const body = await jsonBody(call.request, CLOUD_MAX_DOCUMENT_BYTES + 64 * 1024);
  if (body === null) return refuse(413, 'TOO_LARGE', 'That project is too large to save to your account.');
  const parsed = parseSave(id, body);
  if (typeof parsed === 'string') return refuse(400, 'BAD_REQUEST', parsed);
  const document = JSON.stringify({ schemaVersion: parsed.schemaVersion, project: parsed.project, media: parsed.media });
  const size = new TextEncoder().encode(document).length;
  if (size > CLOUD_MAX_DOCUMENT_BYTES) return refuse(413, 'TOO_LARGE', 'That project is too large to save to your account.');
  const hashes = [...new Set(parsed.media.map((m) => m.hash))];
  const have = await storedHashes(call.deps.db, call.space, hashes);
  const missing = hashes.filter((hash) => !have.has(hash));
  if (missing.length > 0) return refuse(409, 'MISSING_MEDIA', 'Some of this project’s files have not arrived yet.', { missing });
  const a = await access(call);
  if (!fits(a, size)) return storageFull(a);
  const result = await saveVersion(call.deps.db, {
    ownerId: call.space, projectId: id, name: parsed.name, schemaVersion: parsed.schemaVersion, document, hashes,
    baseVersion: parsed.baseVersion, savedBy: call.userId, now: call.deps.now,
  });
  if (result.outcome === 'saved') await recordLook(call.deps.db, call.space, id, parsed.project);
  await trimVersions(call.deps.db, call.space, id, a.versionsKept);
  await sweepOrphans(call.deps.db, call.bucket, call.space, call.deps.now);
  if (result.outcome === 'conflict') {
    const by = call.team === null || call.team.sharer ? 'on another device' : 'by someone else on your team';
    return refuse(409, 'CONFLICT', `This project was changed ${by}. Both are kept: that one is current, and yours is in its version history.`, {
      savedAs: result.version, currentVersion: result.currentVersion,
    });
  }
  return json({ ok: true, version: result.version });
};

const deleteProject: Handler = async (call) => {
  const [id = ''] = call.params;
  const gone = await deleteProjectRows(call.deps.db, call.userId, id);
  if (!gone) return notFound();
  await deletePictures(call.bucket, call.userId, [id]);
  const freed = await sweepOrphans(call.deps.db, call.bucket, call.userId, call.deps.now, 0);
  await recordAudit(call.deps.db, { action: 'cloud.project.deleted', actorId: call.userId, targetType: 'cloud_project', targetId: id, detail: { freedBytes: freed }, ip: call.deps.ip }, call.deps.now);
  return json({ ok: true });
};

const versions: Handler = async (call) => {
  const [id = ''] = call.params;
  const project = await getProject(call.deps.db, call.space, id);
  if (project === null) return notFound();
  const a = await access(call);
  return json({ versions: await listVersions(call.deps.db, call.space, id, project.currentVersion), versionsKept: a.versionsKept });
};

const restore: Handler = async (call) => {
  const [id = '', raw = ''] = call.params;
  const project = await getProject(call.deps.db, call.space, id);
  if (project === null) return notFound();
  const version = await getVersion(call.deps.db, call.space, id, Number(raw));
  if (version === null) return notFound();
  const a = await access(call);
  const size = new TextEncoder().encode(version.document).length;
  if (!fits(a, size)) return storageFull(a);
  const doc = JSON.parse(version.document) as { media?: CloudMediaRef[] };
  const result = await saveVersion(call.deps.db, {
    ownerId: call.space, projectId: id, name: version.name, schemaVersion: version.schemaVersion, document: version.document,
    hashes: (doc.media ?? []).map((m) => m.hash), baseVersion: project.currentVersion, kind: 'restore', savedBy: call.userId, now: call.deps.now,
  });
  if (result.outcome === 'saved') await recordLook(call.deps.db, call.space, id, (doc as { project?: unknown }).project);
  await trimVersions(call.deps.db, call.space, id, a.versionsKept);
  await recordAudit(call.deps.db, {
    action: 'cloud.version.restored', actorId: call.userId, targetType: 'cloud_project', targetId: id,
    before: { version: project.currentVersion }, after: { version: result.version, from: version.version, ...(call.space === call.userId ? {} : { space: call.space }) }, ip: call.deps.ip,
  }, call.deps.now);
  if (result.outcome === 'conflict') {
    return refuse(409, 'CONFLICT', 'This project changed while restoring. Try again.', { savedAs: result.version, currentVersion: result.currentVersion });
  }
  return json({ ok: true, version: result.version, name: version.name, document: doc });
};

/* ── Media ──────────────────────────────────────────────────────────────── */

const headMedia: Handler = async (call) => {
  const [hash = ''] = call.params;
  const row = await getMedia(call.deps.db, call.space, hash);
  return row === null ? new Response(null, { status: 404 }) : new Response(null, { status: 200, headers: { 'Content-Length': String(row.bytes), 'Content-Type': row.type } });
};

const getMediaFile: Handler = async (call) => {
  const [hash = ''] = call.params;
  const row = await getMedia(call.deps.db, call.space, hash);
  if (row === null) return notFound();
  const a = await access(call);
  if (!a.canRead) return refuse(403, 'READ_STOPPED', 'Your plan has ended and your files are over its allowance. Order a plan to open them again.');
  const object = await call.bucket.get(mediaKey(call.space, hash));
  if (object === null) return notFound();
  return new Response(object.body, { status: 200, headers: { 'Content-Type': row.type, 'Content-Length': String(object.size), 'Cache-Control': 'no-store' } });
};

/** The kind and type a media upload says it is, checked against what the studio accepts. */
function mediaHeaders(request: Request, bytes: number): { kind: 'image' | 'video' | 'audio'; type: string } | string {
  const kind = request.headers.get('X-Media-Kind');
  const type = (request.headers.get('Content-Type') ?? '').toLowerCase().split(';')[0]?.trim() ?? '';
  if (!isMediaKind(kind)) return 'Say what kind of file this is.';
  if (!mediaAllowed(kind, type, bytes)) return 'That file is not a type or size the studio accepts.';
  return { kind, type };
}

const putMedia: Handler = async (call) => {
  const [hash = ''] = call.params;
  const declared = Number(call.request.headers.get('Content-Length') ?? NaN);
  if (Number.isFinite(declared) && declared > CLOUD_PART_BYTES) return refuse(413, 'TOO_LARGE', 'Send a file this large in parts.');
  const known = await getMedia(call.deps.db, call.space, hash);
  if (known !== null) return json({ ok: true, hash, bytes: known.bytes, existed: true });
  const bytes = await readCapped(call.request, CLOUD_PART_BYTES);
  if (bytes === null) return refuse(413, 'TOO_LARGE', 'Send a file this large in parts.');
  const what = mediaHeaders(call.request, bytes.byteLength);
  if (typeof what === 'string') return refuse(415, 'UNSUPPORTED_MEDIA', what);
  if (await sha256(bytes) !== hash) return refuse(400, 'HASH_MISMATCH', 'The file did not arrive whole. Try again.');
  const a = await access(call);
  if (!fits(a, bytes.byteLength)) return storageFull(a);
  await call.bucket.put(mediaKey(call.space, hash), bytes, { httpMetadata: { contentType: what.type } });
  await recordMedia(call.deps.db, call.space, { hash, kind: what.kind, type: what.type, bytes: bytes.byteLength }, call.deps.now);
  return json({ ok: true, hash, bytes: bytes.byteLength, existed: false }, 201);
};

const startUpload: Handler = async (call) => {
  const [hash = ''] = call.params;
  const body = await jsonBody(call.request, 4096);
  if (body === null) return refuse(400, 'BAD_REQUEST', 'Send the file’s kind, type and size.');
  const kind = body['kind'];
  const type = typeof body['type'] === 'string' ? body['type'].toLowerCase() : '';
  const size = body['bytes'];
  if (!isMediaKind(kind) || typeof size !== 'number' || !mediaAllowed(kind, type, size)) {
    return refuse(415, 'UNSUPPORTED_MEDIA', 'That file is not a type or size the studio accepts.');
  }
  const known = await getMedia(call.deps.db, call.space, hash);
  if (known !== null) return json({ ok: true, existed: true });
  const a = await access(call);
  if (!fits(a, size)) return storageFull(a);
  const upload = await call.bucket.createMultipartUpload(mediaKey(call.space, hash), { httpMetadata: { contentType: type } });
  const id = crypto.randomUUID();
  await call.deps.db
    .prepare('INSERT INTO cloud_upload (id, owner_id, hash, kind, type, declared_bytes, r2_upload_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(id, call.space, hash, kind, type, size, upload.uploadId, call.deps.now).run();
  return json({ ok: true, existed: false, uploadId: id, partBytes: CLOUD_PART_BYTES }, 201);
};

type UploadRow = { id: string; hash: string; kind: string; type: string; declared_bytes: number; r2_upload_id: string };

async function ownUpload(call: Call): Promise<UploadRow | null> {
  const [hash = '', id = ''] = call.params;
  return call.deps.db
    .prepare('SELECT id, hash, kind, type, declared_bytes, r2_upload_id FROM cloud_upload WHERE owner_id = ? AND id = ? AND hash = ?')
    .bind(call.space, id, hash).first<UploadRow>();
}

const putPart: Handler = async (call) => {
  const upload = await ownUpload(call);
  if (upload === null) return notFound();
  const part = Number(call.params[2]);
  const parts = Math.ceil(upload.declared_bytes / CLOUD_PART_BYTES);
  if (!Number.isInteger(part) || part < 1 || part > parts) return refuse(400, 'BAD_REQUEST', 'That part number is not in this file.');
  const bytes = await readCapped(call.request, CLOUD_PART_BYTES);
  if (bytes === null) return refuse(413, 'TOO_LARGE', `Send parts of at most ${String(CLOUD_PART_BYTES)} bytes.`);
  // Every part but the last is exactly the part size, which R2 needs and which keeps the total honest.
  const expected = part < parts ? CLOUD_PART_BYTES : upload.declared_bytes - CLOUD_PART_BYTES * (parts - 1);
  if (bytes.byteLength !== expected) return refuse(400, 'BAD_REQUEST', 'That part is not the size this file needs.');
  const uploaded = await call.bucket.resumeMultipartUpload(mediaKey(call.space, upload.hash), upload.r2_upload_id).uploadPart(part, bytes);
  return json({ ok: true, partNumber: uploaded.partNumber, etag: uploaded.etag });
};

const completeUpload: Handler = async (call) => {
  const upload = await ownUpload(call);
  if (upload === null) return notFound();
  const body = await jsonBody(call.request, 64 * 1024);
  const list = body?.['parts'];
  if (!Array.isArray(list)) return refuse(400, 'BAD_REQUEST', 'Send the parts as a list.');
  const parts: R2UploadedPart[] = [];
  for (const item of list as unknown[]) {
    const p = item as { partNumber?: unknown; etag?: unknown } | null;
    if (p === null || typeof p !== 'object' || !Number.isInteger(p.partNumber) || typeof p.etag !== 'string') return refuse(400, 'BAD_REQUEST', 'Each part needs its number and etag.');
    parts.push({ partNumber: p.partNumber as number, etag: p.etag });
  }
  if (parts.length !== Math.ceil(upload.declared_bytes / CLOUD_PART_BYTES)) return refuse(400, 'BAD_REQUEST', 'Some parts are missing.');
  const a = await access(call);
  if (!fits(a, upload.declared_bytes)) {
    await abandonUpload(call.deps.db, call.bucket, call.space, upload);
    return storageFull(a);
  }
  const key = mediaKey(call.space, upload.hash);
  const object = await call.bucket.resumeMultipartUpload(key, upload.r2_upload_id).complete(parts.sort((x, y) => x.partNumber - y.partNumber));
  await call.deps.db.prepare('DELETE FROM cloud_upload WHERE owner_id = ? AND id = ?').bind(call.space, upload.id).run();
  if (object.size !== upload.declared_bytes) {
    await call.bucket.delete(key);
    return refuse(400, 'BAD_REQUEST', 'The file did not arrive whole. Try again.');
  }
  await recordMedia(call.deps.db, call.space, { hash: upload.hash, kind: upload.kind, type: upload.type, bytes: object.size }, call.deps.now);
  return json({ ok: true, hash: upload.hash, bytes: object.size }, 201);
};

const cancelUpload: Handler = async (call) => {
  const upload = await ownUpload(call);
  if (upload === null) return notFound();
  await abandonUpload(call.deps.db, call.bucket, call.space, upload);
  return json({ ok: true });
};

/* ── Team designs and comments (D-202) ─────────────────────────────────── */

const share: Handler = async (call) => {
  const [id = ''] = call.params;
  const result = await shareDesign(call.deps.db, call.userId, id, call.deps.now);
  if (!result.ok) return refuse(result.status, result.code, result.message);
  await recordAudit(call.deps.db, { action: 'team.design.shared', actorId: call.userId, targetType: 'cloud_project', targetId: id, detail: { team: result.teamOwnerId }, ip: call.deps.ip }, call.deps.now);
  return json({ ok: true });
};

const unshare: Handler = async (call) => {
  const id = projectOf(call);
  const result = await unshareDesign(call.deps.db, call.userId, call.space, id, call.deps.now);
  if (!result.ok) return refuse(result.status, result.code, result.message);
  await recordAudit(call.deps.db, {
    action: 'team.design.unshared', actorId: call.userId, targetType: 'cloud_project', targetId: id,
    ...(call.space === call.userId ? {} : { detail: { space: call.space } }), ip: call.deps.ip,
  }, call.deps.now);
  return json({ ok: true });
};

const team: Handler = async (call) => json(await teamDesigns(call.deps.db, call.userId, call.deps.now));

const mentions: Handler = async (call) => json(await mentionsOf(call.deps.db, call.userId, call.deps.now));

/** Comments are on a team design only, reached through /team (`teamOnly`), so `call.team` is set. */
function spaceOf(call: Call): TeamSpace {
  if (call.team === null) throw new Error('Comments are reached through a team design.');
  return call.team;
}

/** A comment's writer may not be allowed to comment at all now (a licence that ended). */
function commentRefusal(call: Call): Response | null {
  const refusal = refusalFor(spaceOf(call), 'comment');
  return refusal === null ? null : refuse(refusal.status, refusal.code, refusal.message);
}

const comments: Handler = async (call) => json(await listComments(call.deps.db, spaceOf(call), call.userId));

/** The mention emails, sent after answering: one a person a comment (server/cloud/team.ts). */
async function notifyMentions(call: Call, commentId: string, body: string, notify: readonly Notify[], people: Parameters<typeof emailText>[1]): Promise<void> {
  if (notify.length === 0 || call.deps.send === undefined) return;
  const space = spaceOf(call);
  const project = await getProject(call.deps.db, space.ownerId, space.projectId);
  const author = people.find((p) => p.id === call.userId);
  const email = designMentionEmail({
    authorName: author === undefined ? '' : author.name !== '' ? author.name : author.email,
    designName: project?.name ?? 'a team design',
    comment: emailText(body, people),
    link: designLink(call.deps.config.appUrl, space.ownerId, space.projectId, commentId),
  });
  for (const person of notify) call.deps.send(person.email, email);
}

const addComment: Handler = async (call) => {
  const refused = commentRefusal(call);
  if (refused !== null) return refused;
  const body = await jsonBody(call.request, 16 * 1024);
  if (body === null) return refuse(400, 'BAD_REQUEST', 'Send the comment as JSON.');
  const result = await createComment(call.deps.db, spaceOf(call), call.userId, body, call.deps.now);
  if (!result.ok) return refuse(result.status, result.code, result.message);
  await notifyMentions(call, result.id, String(body['body']), result.notify, result.people);
  return json({ ok: true, id: result.id }, 201);
};

const changeComment: Handler = async (call) => {
  const refused = commentRefusal(call);
  if (refused !== null) return refused;
  const body = await jsonBody(call.request, 16 * 1024);
  if (body === null) return refuse(400, 'BAD_REQUEST', 'Send the comment as JSON.');
  const result = await editComment(call.deps.db, spaceOf(call), call.userId, call.params[1] ?? '', body, call.deps.now);
  if (!result.ok) return refuse(result.status, result.code, result.message);
  await notifyMentions(call, result.id, String(body['body']), result.notify, result.people);
  return json({ ok: true });
};

const removeComment: Handler = async (call) => {
  const refused = commentRefusal(call);
  if (refused !== null) return refused;
  const result = await deleteComment(call.deps.db, spaceOf(call), call.userId, call.params[1] ?? '', call.deps.now);
  return result.ok ? json({ ok: true }) : refuse(result.status, result.code, result.message);
};

const resolveOrReopen = (resolved: boolean): Handler => async (call) => {
  const refused = commentRefusal(call);
  if (refused !== null) return refused;
  const result = await resolveThread(call.deps.db, spaceOf(call), call.userId, call.params[1] ?? '', resolved, call.deps.now);
  return result.ok ? json({ ok: true }) : refuse(result.status, result.code, result.message);
};

const readComments: Handler = async (call) => {
  const body = await jsonBody(call.request, 32 * 1024);
  const ids = body?.['ids'];
  if (!Array.isArray(ids)) return refuse(400, 'BAD_REQUEST', 'Send the comments read as a list.');
  const marked = await markRead(call.deps.db, spaceOf(call), call.userId, ids.filter((id): id is string => typeof id === 'string'), call.deps.now);
  return json({ ok: true, marked });
};

const PROJECT = `^/projects/${ID}`;
const COMMENT_ID = '([A-Za-z0-9-]{1,64})';

const ROUTES: readonly Route[] = [
  { method: 'GET', pattern: /^\/usage$/, limit: API_LIMITS.cloudRead, handler: usage },
  { method: 'GET', pattern: /^\/storage$/, limit: API_LIMITS.cloudRead, handler: storage },
  { method: 'GET', pattern: /^\/projects$/, limit: API_LIMITS.cloudRead, handler: projects },
  { method: 'GET', pattern: new RegExp(`${PROJECT}$`), limit: API_LIMITS.cloudRead, handler: readProject, team: 'view' },
  { method: 'PUT', pattern: new RegExp(`${PROJECT}$`), limit: API_LIMITS.cloudWrite, handler: putProject, body: 'json', team: 'edit' },
  { method: 'DELETE', pattern: new RegExp(`${PROJECT}$`), limit: API_LIMITS.cloudWrite, handler: deleteProject },
  { method: 'GET', pattern: new RegExp(`${PROJECT}/versions$`), limit: API_LIMITS.cloudRead, handler: versions, team: 'view' },
  { method: 'POST', pattern: new RegExp(`${PROJECT}/versions/([1-9][0-9]{0,8})/restore$`), limit: API_LIMITS.cloudWrite, handler: restore, team: 'edit' },
  // The design's picture (D-221): the owner sends and reads it; the team reads it only while it is shared with them.
  { method: 'GET', pattern: new RegExp(`${PROJECT}/picture$`), limit: API_LIMITS.cloudRead, handler: readPicture },
  { method: 'PUT', pattern: new RegExp(`${PROJECT}/picture$`), limit: API_LIMITS.cloudWrite, handler: putPicture, body: 'bytes' },
  { method: 'GET', pattern: new RegExp(`${PROJECT}/picture$`), limit: API_LIMITS.cloudRead, handler: readPicture, team: 'view', teamOnly: true },
  { method: 'POST', pattern: new RegExp(`${PROJECT}/share$`), limit: API_LIMITS.team, handler: share },
  // Stopping: the sharer from their own space or from the team's; the owner and admins from the team's.
  { method: 'DELETE', pattern: new RegExp(`${PROJECT}/share$`), limit: API_LIMITS.team, handler: unshare, team: 'view' },
  // Starred designs (D-219, ./library.ts): the caller's own space only.
  { method: 'POST', pattern: new RegExp(`${PROJECT}/star$`), limit: API_LIMITS.cloudWrite, handler: starDesign },
  { method: 'DELETE', pattern: new RegExp(`${PROJECT}/star$`), limit: API_LIMITS.cloudWrite, handler: unstarDesign },
  { method: 'POST', pattern: /^\/stars$/, limit: API_LIMITS.cloudWrite, handler: carryStars, body: 'json' },
  { method: 'GET', pattern: /^\/team$/, limit: API_LIMITS.cloudRead, handler: team },
  { method: 'GET', pattern: /^\/mentions$/, limit: API_LIMITS.cloudRead, handler: mentions },
  { method: 'GET', pattern: new RegExp(`${PROJECT}/comments$`), limit: API_LIMITS.cloudRead, handler: comments, team: 'view', teamOnly: true },
  { method: 'POST', pattern: new RegExp(`${PROJECT}/comments$`), limit: API_LIMITS.comment, handler: addComment, body: 'json', team: 'view', teamOnly: true },
  { method: 'POST', pattern: new RegExp(`${PROJECT}/comments/read$`), limit: API_LIMITS.cloudWrite, handler: readComments, body: 'json', team: 'view', teamOnly: true },
  { method: 'PATCH', pattern: new RegExp(`${PROJECT}/comments/${COMMENT_ID}$`), limit: API_LIMITS.cloudWrite, handler: changeComment, body: 'json', team: 'view', teamOnly: true },
  { method: 'DELETE', pattern: new RegExp(`${PROJECT}/comments/${COMMENT_ID}$`), limit: API_LIMITS.cloudWrite, handler: removeComment, team: 'view', teamOnly: true },
  { method: 'POST', pattern: new RegExp(`${PROJECT}/comments/${COMMENT_ID}/resolve$`), limit: API_LIMITS.cloudWrite, handler: resolveOrReopen(true), team: 'view', teamOnly: true },
  { method: 'POST', pattern: new RegExp(`${PROJECT}/comments/${COMMENT_ID}/reopen$`), limit: API_LIMITS.cloudWrite, handler: resolveOrReopen(false), team: 'view', teamOnly: true },
  { method: 'HEAD', pattern: new RegExp(`^/media/${HASH}$`), limit: API_LIMITS.cloudRead, handler: headMedia, team: 'view' },
  { method: 'GET', pattern: new RegExp(`^/media/${HASH}$`), limit: API_LIMITS.cloudRead, handler: getMediaFile, team: 'view' },
  { method: 'PUT', pattern: new RegExp(`^/media/${HASH}$`), limit: API_LIMITS.cloudUpload, handler: putMedia, body: 'bytes', team: 'edit' },
  { method: 'POST', pattern: new RegExp(`^/media/${HASH}/uploads$`), limit: API_LIMITS.cloudUpload, handler: startUpload, body: 'json', team: 'edit' },
  { method: 'PUT', pattern: new RegExp(`^/media/${HASH}/uploads/${ID.replace('64', '36')}/([1-9][0-9]{0,4})$`), limit: API_LIMITS.cloudUpload, handler: putPart, body: 'bytes', team: 'edit' },
  { method: 'POST', pattern: new RegExp(`^/media/${HASH}/uploads/${ID.replace('64', '36')}/complete$`), limit: API_LIMITS.cloudUpload, handler: completeUpload, body: 'json', team: 'edit' },
  { method: 'DELETE', pattern: new RegExp(`^/media/${HASH}/uploads/${ID.replace('64', '36')}$`), limit: API_LIMITS.cloudUpload, handler: cancelUpload, team: 'edit' },
  // The Bin (D-220, server/cloud/bin.ts): the caller's own designs only.
  ...BIN_ROUTES,
];

const TEAM_PATH = new RegExp(`^/team/${ID}/${ID}(/.*)?$`);

/**
 * A path under /team/:owner/:project as the route it stands for, with the
 * project in the address: `''` is the project, `/versions…`, `/share`,
 * `/comments…` and `/picture` are under it, `/media/…` is the space's media. Null for
 * anything else.
 */
function teamInner(project: string, sub: string): string | null {
  if (sub === '' || /^\/(versions|share|comments|picture)(\/|$)/.test(sub)) return `/projects/${project}${sub}`;
  if (sub.startsWith('/media/')) return sub;
  return null;
}

/** Answers a path under /api/cloud, or null for any other path. */
export async function handleCloudApi(request: Request, path: string, deps: CloudDeps): Promise<Response | null> {
  if (path !== CLOUD_API && !path.startsWith(`${CLOUD_API}/`)) return null;
  let rest = path.slice(CLOUD_API.length);
  // A team design (D-202): the sharer's space, reached by the team.
  const teamMatch = TEAM_PATH.exec(rest);
  const teamAddress = teamMatch === null ? null : { owner: teamMatch[1] ?? '', project: teamMatch[2] ?? '' };
  if (teamMatch !== null && teamAddress !== null) {
    const inner = teamInner(teamAddress.project, teamMatch[3] ?? '');
    if (inner === null) return refuse(404, 'NOT_FOUND', 'There is nothing here.');
    rest = inner;
  }
  let route: Route | null = null;
  let params: string[] = [];
  let pathKnown = false;
  for (const candidate of ROUTES) {
    const match = candidate.pattern.exec(rest);
    if (match === null) continue;
    if (teamAddress === null ? candidate.teamOnly === true : candidate.team === undefined) continue;
    pathKnown = true;
    if (candidate.method !== request.method) continue;
    route = candidate;
    params = match.slice(1);
    break;
  }
  if (route === null) return pathKnown ? refuse(405, 'METHOD_NOT_ALLOWED', 'Not like that.') : refuse(404, 'NOT_FOUND', 'There is nothing here.');
  const account = await deps.account();
  if (account === null) return refuse(401, 'UNAUTHORIZED', 'Sign in to save to your account.');
  if (deps.bucket === undefined) return refuse(503, 'CLOUD_UNAVAILABLE', 'Saving to your account is not switched on yet. Your projects are saved on this device.');
  if (route.method !== 'GET' && route.method !== 'HEAD' && !fromSite(request, deps.config, route.body)) {
    return refuse(403, 'FORBIDDEN', 'Changes come from the studio only.');
  }
  // Ids from the address are checked before any query, though every query is the account's own anyway.
  if (params.some((p) => p.length > 64) || (rest.startsWith('/projects/') && !PROJECT_ID_PATTERN.test(params[0] ?? ''))) {
    return refuse(400, 'BAD_REQUEST', 'That id is not one the studio makes.');
  }
  const verdict = await takeApiAllowance(deps.db, route.limit, account.id, deps.now);
  if (!verdict.allowed) {
    return json({ code: 'TOO_MANY_REQUESTS', message: 'Too many requests. Wait a minute, then try again.' }, 429, { 'Retry-After': String(verdict.retryAfterSeconds) });
  }
  const own = { request, deps, userId: account.id, paidPlan: account.paidPlan, bucket: deps.bucket, params, space: account.id, spacePlan: account.paidPlan, team: null };
  // A design in the Bin (D-220) cannot be opened, saved or shared until it is restored.
  if (teamAddress === null || route.team === undefined) return await binnedRefusal(deps.db, account.id, request.method, rest) ?? route.handler(own);
  // Whose space, and whether the caller may do this there: from the caller's team now, never from the address alone.
  const space = await teamSpace(deps.db, account.id, teamAddress.owner, teamAddress.project, deps.now);
  if (space === null) return refuse(404, 'NOT_SHARED', 'That design is not shared with your team.');
  // Comments are on designs shared with a team, never on a design that is only someone's own.
  if (route.teamOnly === true && !space.shared) return refuse(404, 'NOT_SHARED', 'Share this design with your team to comment on it.');
  const refusal = refusalFor(space, route.team);
  if (refusal !== null) return refuse(refusal.status, refusal.code, refusal.message);
  const spacePlan = space.sharer ? account.paidPlan : await paidPlanOf(deps.db, space.ownerId, deps.now);
  return await binnedRefusal(deps.db, space.ownerId, request.method, rest) ?? route.handler({ ...own, space: space.ownerId, spacePlan, team: space });
}

/** The plan a space's owner is on now, for its allowance and versions kept. */
async function paidPlanOf(db: D1Database, id: string, now: number): Promise<PlanId> {
  const row = await db.prepare('SELECT plan, planEndsAt FROM "user" WHERE id = ?').bind(id).first<{ plan: string | null; planEndsAt: string | number | null }>();
  return row === null ? 'free' : effectivePlan(row.plan, row.planEndsAt, now);
}
