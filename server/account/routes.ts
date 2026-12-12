import {
  ACCOUNT_API, AVATAR_EXTENSIONS, AVATAR_MAX_BYTES, AVATAR_URL_PATTERN, avatarKey, checkName, isAvatarType, sniffImage,
} from '../../src/account/profileRules';
import { isAdmin, type SessionUser } from '../admin';
import { recordAudit } from '../audit';
import type { Auth } from '../auth';
import { readCapped } from '../cloud/routes';
import type { AppConfig } from '../config';
import type { D1Database, R2Bucket } from '../env';
import { teamContextOf } from '../orders/team';
import { API_LIMITS, takeApiAllowance, type ApiLimit } from '../rateLimit';

/**
 * The profile (D-204): the person's display name and picture.
 *
 *   PATCH  /api/account/profile                 change the display name ({ name }), 1 to 80 characters
 *   PUT    /api/account/avatar                  a new picture: WebP, PNG or JPEG bytes, at most 512 KB
 *   DELETE /api/account/avatar                  remove it: back to the default avatar
 *   GET    /api/account/avatar/:userId/:file    a picture, to the person, their team and admins
 *
 * Every route needs a signed-in session, and works on the session's own
 * account: no id from the browser names whose name or picture changes. The
 * email address cannot be changed here or anywhere else (Better Auth's
 * change-email routes are switched off, server/auth.ts).
 *
 * A picture is kept in R2 under `avatars/<user id>/<random>.<ext>`, and its
 * address in the user's `image` field, which the session already carries.
 * The bytes are checked by their own first bytes, not by the Content-Type
 * alone. Replacing or removing a picture deletes the old object; deleting
 * the account deletes it too (server/auth.ts). The Google account picture a
 * Google sign-in leaves in `image` is never shown (the site loads no images
 * from other companies) and is replaced by the first upload.
 *
 * A picture is served only to someone signed in who is that person, shares a
 * team with them, or is an admin; and only while it is their current one.
 */

export type AccountDeps = {
  readonly db: D1Database;
  readonly bucket: R2Bucket | undefined;
  readonly auth: Auth;
  readonly config: AppConfig;
  readonly now: number;
  readonly ip: string | null;
};

function json(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra } });
}

const refuse = (status: number, code: string, message: string): Response => json({ code, message }, status);

/** Changes come from the site itself (its Origin); a JSON body says so. */
function fromSite(request: Request, config: AppConfig, body: 'json' | 'bytes' | 'none'): boolean {
  const origin = request.headers.get('Origin');
  if (origin === null || !config.origins.includes(origin)) return false;
  if (body === 'json') return (request.headers.get('Content-Type') ?? '').toLowerCase().startsWith('application/json');
  return true;
}

type Me = SessionUser & { readonly image?: string | null | undefined; readonly name?: string };

type Route = {
  readonly method: string;
  readonly pattern: RegExp;
  readonly limit: ApiLimit;
  readonly body: 'json' | 'bytes' | 'none';
  readonly handler: (call: Call) => Promise<Response>;
};

type Call = { readonly request: Request; readonly deps: AccountDeps; readonly me: Me; readonly params: readonly string[] };

/** Who may see `userId`'s picture: themselves, an admin, or someone on the same team now. */
async function maySee(deps: AccountDeps, me: Me, userId: string): Promise<boolean> {
  if (me.id === userId) return true;
  if (isAdmin(me, deps.config.adminEmails)) return true;
  const [mine, theirs] = await Promise.all([teamContextOf(deps.db, me.id, deps.now), teamContextOf(deps.db, userId, deps.now)]);
  return mine !== null && theirs !== null && mine.ownerId === theirs.ownerId;
}

async function currentImage(db: D1Database, userId: string): Promise<string | null> {
  const row = await db.prepare('SELECT image FROM "user" WHERE id = ?').bind(userId).first<{ image: string | null }>();
  return row?.image ?? null;
}

async function setImage(db: D1Database, userId: string, image: string | null, now: number): Promise<void> {
  await db.prepare('UPDATE "user" SET image = ?, updatedAt = ? WHERE id = ?').bind(image, new Date(now).toISOString(), userId).run();
}

/**
 * Deletes a stored picture's object; a Google picture or nothing at all is left alone.
 * Only a picture under `ownerId`'s own folder is ever deleted, whatever address `image` holds.
 */
export async function deleteAvatarObject(bucket: R2Bucket | undefined, image: unknown, ownerId: string): Promise<boolean> {
  const key = avatarKey(image);
  if (key === null || bucket === undefined || !key.startsWith(`avatars/${ownerId}/`)) return false;
  await bucket.delete(key);
  return true;
}

function randomName(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const updateProfile = async (call: Call): Promise<Response> => {
  const bytes = await readCapped(call.request, 4096);
  if (bytes === null) return refuse(413, 'TOO_LARGE', 'That is too long for a name.');
  let body: unknown;
  try { body = JSON.parse(new TextDecoder().decode(bytes)); } catch { body = null; }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return refuse(400, 'BAD_REQUEST', 'Send your name.');
  const fields = Object.keys(body);
  // Only the name: the email, the plan and the role are never changed here, whatever is sent.
  if (fields.some((field) => field !== 'name')) return refuse(400, 'BAD_REQUEST', 'Only your name can be changed here.');
  const checked = checkName((body as { name?: unknown }).name);
  if (!checked.ok) return refuse(400, 'INVALID_NAME', checked.message);
  await call.deps.db.prepare('UPDATE "user" SET name = ?, updatedAt = ? WHERE id = ?')
    .bind(checked.name, new Date(call.deps.now).toISOString(), call.me.id).run();
  return json({ ok: true, name: checked.name });
};

const putAvatar = async (call: Call): Promise<Response> => {
  const bucket = call.deps.bucket;
  if (bucket === undefined) return refuse(503, 'PICTURES_UNAVAILABLE', 'Pictures cannot be saved here yet.');
  const type = (call.request.headers.get('Content-Type') ?? '').toLowerCase().split(';')[0]?.trim() ?? '';
  if (!isAvatarType(type)) return refuse(415, 'UNSUPPORTED_MEDIA', 'Choose a WebP, PNG or JPEG picture.');
  const bytes = await readCapped(call.request, AVATAR_MAX_BYTES);
  if (bytes === null) return refuse(413, 'TOO_LARGE', 'That picture is too large. Choose one under 512 KB.');
  const sniffed = sniffImage(bytes);
  if (sniffed === null || sniffed !== type) return refuse(400, 'NOT_AN_IMAGE', 'That file is not the picture it says it is. Choose another.');
  const file = `${randomName()}.${AVATAR_EXTENSIONS[sniffed]}`;
  const image = `${ACCOUNT_API}/avatar/${call.me.id}/${file}`;
  await bucket.put(`avatars/${call.me.id}/${file}`, bytes, { httpMetadata: { contentType: sniffed } });
  const before = await currentImage(call.deps.db, call.me.id);
  await setImage(call.deps.db, call.me.id, image, call.deps.now);
  const replaced = await deleteAvatarObject(bucket, before, call.me.id);
  await recordAudit(call.deps.db, { action: 'account.avatar.set', actorId: call.me.id, targetType: 'user', targetId: call.me.id, detail: { replaced, bytes: bytes.byteLength }, ip: call.deps.ip }, call.deps.now);
  return json({ ok: true, image }, 201);
};

const deleteAvatar = async (call: Call): Promise<Response> => {
  const before = await currentImage(call.deps.db, call.me.id);
  if (before === null) return json({ ok: true, image: null });
  await setImage(call.deps.db, call.me.id, null, call.deps.now);
  const removed = await deleteAvatarObject(call.deps.bucket, before, call.me.id);
  await recordAudit(call.deps.db, { action: 'account.avatar.removed', actorId: call.me.id, targetType: 'user', targetId: call.me.id, detail: { removed }, ip: call.deps.ip }, call.deps.now);
  return json({ ok: true, image: null });
};

const getAvatar = async (call: Call): Promise<Response> => {
  const [userId = '', file = ''] = call.params;
  const notFound = refuse(404, 'NOT_FOUND', 'There is no picture here.');
  if (call.deps.bucket === undefined) return notFound;
  // Someone outside the team is told the same as for a picture that does not exist.
  if (!await maySee(call.deps, call.me, userId)) return notFound;
  const address = `${ACCOUNT_API}/avatar/${userId}/${file}`;
  if (await currentImage(call.deps.db, userId) !== address) return notFound;
  const object = await call.deps.bucket.get(`avatars/${userId}/${file}`);
  if (object === null) return notFound;
  const type = object.httpMetadata?.contentType;
  return new Response(object.body, {
    status: 200,
    headers: {
      'Content-Type': type !== undefined && isAvatarType(type) ? type : 'application/octet-stream',
      'Content-Length': String(object.size),
      // Each picture has an address of its own, never reused: kept as long as the browser likes, by this browser only.
      'Cache-Control': 'private, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': 'inline',
    },
  });
};

const ROUTES: readonly Route[] = [
  { method: 'PATCH', pattern: /^\/profile$/, limit: API_LIMITS.profile, body: 'json', handler: updateProfile },
  { method: 'PUT', pattern: /^\/avatar$/, limit: API_LIMITS.profile, body: 'bytes', handler: putAvatar },
  { method: 'DELETE', pattern: /^\/avatar$/, limit: API_LIMITS.profile, body: 'none', handler: deleteAvatar },
  { method: 'GET', pattern: new RegExp(AVATAR_URL_PATTERN.source.replace('^\\/api\\/account', '^')), limit: API_LIMITS.avatarRead, body: 'none', handler: getAvatar },
];

/** Whether a path is a stored picture, whose answer keeps its own caching (server/app.ts `finish`). */
export function isAvatarPath(path: string): boolean {
  return AVATAR_URL_PATTERN.test(path);
}

/** Answers a path under /api/account, or null for any other path. */
export async function handleAccountApi(request: Request, path: string, deps: AccountDeps): Promise<Response | null> {
  if (path !== ACCOUNT_API && !path.startsWith(`${ACCOUNT_API}/`)) return null;
  const rest = path.slice(ACCOUNT_API.length);
  let route: Route | null = null;
  let params: string[] = [];
  let known = false;
  for (const candidate of ROUTES) {
    const match = candidate.pattern.exec(rest);
    if (match === null) continue;
    known = true;
    if (candidate.method !== request.method) continue;
    route = candidate;
    params = match.slice(1);
    break;
  }
  if (route === null) return known ? refuse(405, 'METHOD_NOT_ALLOWED', 'Not like that.') : refuse(404, 'NOT_FOUND', 'There is nothing here.');
  const session = await deps.auth.api.getSession({ headers: request.headers });
  if (session === null) return refuse(401, 'UNAUTHORIZED', 'Sign in first.');
  if (route.method !== 'GET' && !fromSite(request, deps.config, route.body)) return refuse(403, 'FORBIDDEN', 'Changes come from the site only.');
  const verdict = await takeApiAllowance(deps.db, route.limit, session.user.id, deps.now);
  if (!verdict.allowed) {
    return json({ code: 'TOO_MANY_REQUESTS', message: 'Too many tries. Wait a minute, then try again.' }, 429, { 'Retry-After': String(verdict.retryAfterSeconds) });
  }
  return route.handler({ request, deps, me: session.user, params });
}
