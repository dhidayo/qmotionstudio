import {
  ATTACHMENTS_API, ATTACHMENT_LARGEST, ATTACHMENT_MAX_BYTES, attachmentKind, cleanFileName, sniffType, type Attachment,
} from '../src/messages/attachmentRules';
import type { AppConfig } from './config';
import type { D1Database, R2Bucket } from './env';
export { attachmentsOf, claimAttachments, dropAttachments, dropAttachmentsOf, pendingAttachments, sweepAttachments } from './attachmentStore';
import { cloudAccess } from './cloud/access';
import { teamSpace } from './cloud/team';
import { readCapped } from './cloud/routes';
import { reach } from './messages/store';
import { teamContextOf } from './orders/team';
import { API_LIMITS, takeApiAllowance } from './rateLimit';

/**
 * Files attached to team messages and design comments (D-234), under
 * /api/team/attachments:
 *
 *   POST /?name=<file name>   the file as the body: kept until a message or comment carries it
 *   GET  /:id[?download=1]    the file, to whoever may read what it is attached to
 *
 * A file is sent up first and attached when the message or comment is sent
 * (`pendingAttachments`, then `claimAttachments`), so a large clip never
 * holds up the words. Only someone on an active team sends files; only to
 * their own team; only pictures, clips and sound, told by their own bytes;
 * and each counts towards the team's storage. A file is read only by those
 * who can read its message (the conversation's people) or its comment (those
 * the design is shared with), and its uploader before it is sent. It is
 * served as itself, never as a page: `nosniff`, a policy that runs nothing,
 * and a name that cannot break the header.
 *
 * Deleting a message or comment marks its files; the daily job
 * (`sweepAttachments`) removes marked files, files whose message or comment
 * has gone, and uploads never sent within a day.
 */

export type AttachmentsDeps = {
  readonly db: D1Database;
  readonly bucket: R2Bucket | undefined;
  readonly config: AppConfig;
  readonly now: number;
  readonly account: () => Promise<{ readonly id: string } | null>;
};

/** Uploads not yet sent, at most, for one person: enough for a few messages' worth. */
const PENDING_MAX = 24;

type Row = {
  readonly id: string;
  readonly uploader_id: string;
  readonly team_owner_id: string;
  readonly parent_kind: string | null;
  readonly parent_id: string | null;
  readonly key: string;
  readonly name: string;
  readonly type: string;
  readonly bytes: number;
  readonly deleted_at: number | null;
};

const COLUMNS = 'id, uploader_id, team_owner_id, parent_kind, parent_id, key, name, type, bytes, deleted_at';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
}

const refuse = (status: number, code: string, message: string): Response => json({ code, message }, status);

const toAttachment = (row: Pick<Row, 'id' | 'name' | 'type' | 'bytes'>): Attachment => ({ id: row.id, name: row.name, type: row.type, bytes: row.bytes });

/** The header's file name: plain ASCII as a fallback, and the real name encoded. */
function disposition(name: string, download: boolean): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `${download ? 'attachment' : 'inline'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

/* ── Sending a file up ──────────────────────────────────────────────────── */

async function upload(request: Request, deps: AttachmentsDeps, bucket: R2Bucket, userId: string): Promise<Response> {
  const context = await teamContextOf(deps.db, userId, deps.now);
  if (context === null) return refuse(403, 'NO_TEAM', 'You are not on a team. Sharing files is part of the Team plan.');
  if (!context.active) return refuse(403, 'TEAM_ENDED', 'Your team’s licence has ended, so files cannot be shared.');
  const pending = await deps.db
    .prepare('SELECT COUNT(*) AS n FROM attachment WHERE uploader_id = ? AND parent_id IS NULL AND deleted_at IS NULL')
    .bind(userId).first<{ n: number }>();
  if ((pending?.n ?? 0) >= PENDING_MAX) return refuse(429, 'TOO_MANY_FILES', 'Send the files you have attached before adding more.');

  const bytes = await readCapped(request, ATTACHMENT_LARGEST);
  if (bytes === null) return refuse(413, 'TOO_LARGE', 'That file is too large to attach.');
  const type = sniffType(bytes);
  const kind = type === null ? null : attachmentKind(type);
  if (type === null || kind === null) return refuse(415, 'UNSUPPORTED', 'Attach a picture, a video or a sound.');
  if (bytes.byteLength > ATTACHMENT_MAX_BYTES[kind]) return refuse(413, 'TOO_LARGE', 'That file is too large to attach.');

  // Counted towards the team's storage, as a design's media is.
  const access = await cloudAccess(deps.db, { id: userId, paidPlan: 'team' }, deps.now);
  if (access.usedBytes + bytes.byteLength > access.limitBytes) {
    return refuse(507, 'STORAGE_FULL', 'Your team’s storage is full. Delete designs or files you no longer need, then try again.');
  }

  const id = crypto.randomUUID();
  const key = `attachments/${context.ownerId}/${id}`;
  const name = cleanFileName(new URL(request.url).searchParams.get('name') ?? '');
  await bucket.put(key, bytes, { httpMetadata: { contentType: type } });
  await deps.db
    .prepare('INSERT INTO attachment (id, uploader_id, team_owner_id, key, name, type, bytes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(id, userId, context.ownerId, key, name, type, bytes.byteLength, deps.now).run();
  return json({ attachment: toAttachment({ id, name, type, bytes: bytes.byteLength }) }, 201);
}

/* ── Reading a file ─────────────────────────────────────────────────────── */

/** Whether the caller may read what the file is attached to. */
async function mayRead(db: D1Database, row: Row, userId: string, now: number): Promise<boolean> {
  if (row.parent_id === null) return row.uploader_id === userId;
  if (row.parent_kind === 'message') {
    const message = await db.prepare('SELECT conversation_id FROM team_message WHERE id = ? AND deleted_at IS NULL')
      .bind(row.parent_id).first<{ conversation_id: string }>();
    if (message === null) return false;
    return (await reach(db, userId, message.conversation_id, now)).ok;
  }
  if (row.parent_kind === 'comment') {
    const comment = await db.prepare('SELECT project_owner_id AS owner_id, project_id FROM design_comment WHERE id = ? AND deleted_at IS NULL')
      .bind(row.parent_id).first<{ owner_id: string; project_id: string }>();
    if (comment === null) return false;
    return (await teamSpace(db, userId, comment.owner_id, comment.project_id, now)) !== null;
  }
  return false;
}

async function read(request: Request, deps: AttachmentsDeps, bucket: R2Bucket, userId: string, id: string): Promise<Response> {
  const row = await deps.db.prepare(`SELECT ${COLUMNS} FROM attachment WHERE id = ?`).bind(id).first<Row>();
  // Not there and not yours read the same, so an id says nothing about anyone else's files.
  if (row === null || row.deleted_at !== null || !(await mayRead(deps.db, row, userId, deps.now))) {
    return refuse(404, 'NOT_FOUND', 'That file is not there any more.');
  }
  const object = await bucket.get(row.key);
  if (object === null) return refuse(404, 'NOT_FOUND', 'That file is not there any more.');
  const download = new URL(request.url).searchParams.get('download') === '1';
  return new Response(object.body, {
    headers: {
      'Content-Type': row.type,
      'Content-Length': String(object.size),
      'Content-Disposition': disposition(row.name, download),
      'X-Content-Type-Options': 'nosniff',
      // Shown in our pages only, and never as a page of its own that could run anything.
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cross-Origin-Resource-Policy': 'same-origin',
      // Private to this browser; a file never changes once sent.
      'Cache-Control': 'private, max-age=86400, immutable',
    },
  });
}

/* ── Routes ─────────────────────────────────────────────────────────────── */

const ID_PATH = /^\/([A-Za-z0-9-]{1,64})$/;

/** Answers a path under /api/team/attachments, or null for any other path. */
export async function handleAttachmentsApi(request: Request, path: string, deps: AttachmentsDeps): Promise<Response | null> {
  if (path !== ATTACHMENTS_API && !path.startsWith(`${ATTACHMENTS_API}/`)) return null;
  const rest = path.slice(ATTACHMENTS_API.length);
  const idMatch = ID_PATH.exec(rest);
  const isUpload = rest === '' || rest === '/';
  if (!isUpload && idMatch === null) return refuse(404, 'NOT_FOUND', 'There is nothing here.');
  if ((isUpload && request.method !== 'POST') || (idMatch !== null && request.method !== 'GET')) {
    return refuse(405, 'METHOD_NOT_ALLOWED', 'Not like that.');
  }
  const account = await deps.account();
  if (account === null) return refuse(401, 'UNAUTHORIZED', 'Sign in to see shared files.');
  if (deps.bucket === undefined) return refuse(503, 'CLOUD_UNAVAILABLE', 'Sharing files is not switched on yet.');
  if (isUpload) {
    // From one of our own pages only.
    const origin = request.headers.get('Origin');
    if (origin === null || !deps.config.origins.includes(origin)) return refuse(403, 'FORBIDDEN', 'Changes come from the site only.');
    const verdict = await takeApiAllowance(deps.db, API_LIMITS.message, account.id, deps.now);
    if (!verdict.allowed) return refuse(429, 'TOO_MANY_REQUESTS', 'Too many files for now. Wait a few minutes, then try again.');
    return upload(request, deps, deps.bucket, account.id);
  }
  const verdict = await takeApiAllowance(deps.db, API_LIMITS.messageRead, account.id, deps.now);
  if (!verdict.allowed) return refuse(429, 'TOO_MANY_REQUESTS', 'Too many requests for now. Wait a minute, then try again.');
  return read(request, deps, deps.bucket, account.id, idMatch?.[1] ?? '');
}
