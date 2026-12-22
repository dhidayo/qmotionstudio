import { BRAND } from '../../src/brand';
import {
  CAPTION_MAX, PLATFORMS, SOCIAL_API, SOCIAL_MAX_BYTES, SOCIAL_PART_BYTES, SOCIAL_PICTURE_MAX_BYTES, TITLE_MAX, isPlatformId, isSocialMediaType, matchesSocialType,
  type PlatformId, type SocialPost,
} from '../../src/social/rules';
import type { Auth } from '../auth';
import { readCapped } from '../cloud/routes';
import type { AppConfig } from '../config';
import type { D1Database, R2Bucket, R2UploadedPart } from '../env';
import { API_LIMITS, takeApiAllowance, type ApiLimit } from '../rateLimit';
import { SocialError, type Connector, type ConnectedIdentity, type Fetch, type MediaFile, type PostInput, type PublishOutcome } from './connector';
import { CONNECTORS } from './connectors';
import { pkceChallenge, pkceVerifier, randomToken, signMedia, socialKeys, verifyMedia, type SocialKeys } from './crypto';
import { enabledPlatforms, mayUse, type SocialSettings } from './settings';
import {
  claimPost, deleteAccountRow, deleteMedia, getMedia, getMediaById, getPost, insertPost, listAccounts, mediaKey, newId, openAccount, releaseMedia,
  saveState, saveTokens, takeState, toPost, updatePost, upsertAccount, type MediaRow, type OpenAccount, type PostRow,
} from './store';

/**
 * Posting to connected social media accounts (D-226), switched off.
 *
 *   GET    /api/social/status                     { on: true, platforms }: which platforms can be connected
 *   GET    /api/social/accounts                   the person's connected accounts (never a token)
 *   POST   /api/social/connect/:platform          { url }: where to send the browser to allow the app
 *   GET    /api/social/callback/:platform         the platform sends the browser back here
 *   DELETE /api/social/accounts/:id               disconnect: access withdrawn where the platform allows, tokens deleted
 *   POST   /api/social/media                      { type, size }: start sending an exported file
 *   PUT    /api/social/media/:id/parts/:n         one part of it, 8 MB
 *   POST   /api/social/media/:id/complete         { parts }: the file is whole
 *   DELETE /api/social/media/:id                  delete it now
 *   GET    /api/social/media/:id/file?e=&s=       the file, to a platform, by a signed address good for two hours
 *   POST   /api/social/posts                      { mediaId, accountIds, caption, title?, privacy? }: post it
 *   GET    /api/social/posts/:id                  how a post is going; asks the platform while it is processing
 *
 * When posting is off (server/social/settings.ts), every one of these is 404,
 * whoever asks. When it is on, every route but the signed file address needs
 * a session, and a tester's address while `SOCIAL_TESTERS` is set (404
 * otherwise); changes need one of our origins; every route has a limit.
 */

export type SocialDeps = {
  readonly db: D1Database;
  readonly bucket: R2Bucket | undefined;
  readonly settings: SocialSettings | null;
  readonly auth: Auth;
  readonly config: AppConfig;
  readonly now: number;
  readonly fetch: Fetch;
};

function json(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra } });
}

const refuse = (status: number, code: string, message: string): Response => json({ code, message }, status);
const notFound = (): Response => refuse(404, 'NOT_FOUND', 'There is nothing here.');

type Me = { readonly id: string; readonly email: string };

type Call = {
  readonly request: Request;
  readonly url: URL;
  readonly deps: SocialDeps;
  readonly settings: SocialSettings;
  readonly keys: SocialKeys;
  readonly me: Me;
  readonly sessionId: string;
  readonly params: readonly string[];
};

type Route = {
  readonly method: string;
  readonly pattern: RegExp;
  readonly limit: ApiLimit;
  readonly body: 'json' | 'bytes' | 'none';
  /** The callback is a top-level navigation from the platform: no Origin to check. */
  readonly navigation?: true;
  readonly handler: (call: Call) => Promise<Response>;
};

function fromSite(request: Request, config: AppConfig, body: 'json' | 'bytes' | 'none'): boolean {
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

/** Plain text: control characters other than new lines removed, trimmed. */
function cleanText(value: unknown, max: number): string | null {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') return null;
  // eslint-disable-next-line no-control-regex -- removing control characters is the point
  const clean = value.replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, '').trim();
  return clean.length > max ? null : clean;
}

const redirectUri = (config: AppConfig, platform: PlatformId): string => `${config.appUrl}${SOCIAL_API}/callback/${platform}`;

function connectorFor(call: Call, platform: PlatformId): Connector | null {
  const credentials = call.settings.platforms[platform];
  return credentials === undefined ? null : CONNECTORS[platform](credentials, call.deps.fetch);
}

const ID = '([0-9a-f]{32})';

/* ── Status and accounts ─────────────────────────────────────────────── */

const status = (call: Call): Promise<Response> => Promise.resolve(json({ on: true, platforms: enabledPlatforms(call.settings) }));

const accounts = async (call: Call): Promise<Response> => json({ accounts: await listAccounts(call.deps.db, call.me.id) });

const connect = async (call: Call): Promise<Response> => {
  const platform = call.params[0];
  if (!isPlatformId(platform)) return notFound();
  const connector = connectorFor(call, platform);
  if (connector === null) return notFound();
  const state = randomToken(32);
  const verifier = pkceVerifier();
  await saveState(call.deps.db, call.keys, { state, ownerId: call.me.id, sessionId: call.sessionId, platform, verifier, now: call.deps.now });
  const url = connector.authoriseUrl({ state, redirectUri: redirectUri(call.deps.config, platform), codeChallenge: await pkceChallenge(verifier) });
  return json({ url });
};

/** Back to the account page with one of a few fixed words, never anything from the platform. */
function backToAccount(config: AppConfig, outcome: 'connected' | 'cancelled' | 'failed' | 'no-pages' | 'no-channel'): Response {
  return new Response(null, { status: 302, headers: { Location: `${config.appUrl}/account?social=${outcome}#connected-accounts`, 'Cache-Control': 'no-store' } });
}

const callback = async (call: Call): Promise<Response> => {
  const platform = call.params[0];
  if (!isPlatformId(platform)) return notFound();
  const connector = connectorFor(call, platform);
  if (connector === null) return notFound();
  const state = call.url.searchParams.get('state') ?? '';
  const code = call.url.searchParams.get('code') ?? '';
  // The state is checked and used up first, whatever else the platform sent.
  const verifier = await takeState(call.deps.db, call.keys, { state, ownerId: call.me.id, sessionId: call.sessionId, platform, now: call.deps.now });
  if (verifier === null) return backToAccount(call.deps.config, 'failed');
  if (call.url.searchParams.has('error') || call.url.searchParams.has('error_code') || code === '' || code.length > 2048) {
    return backToAccount(call.deps.config, 'cancelled');
  }
  let found: ConnectedIdentity[];
  try {
    const tokens = await connector.exchangeCode(code, redirectUri(call.deps.config, platform), verifier);
    found = await connector.accounts(tokens);
  } catch (error) {
    if (error instanceof SocialError && error.code === 'NO_CHANNEL') return backToAccount(call.deps.config, 'no-channel');
    return backToAccount(call.deps.config, 'failed');
  }
  if (found.length === 0) return backToAccount(call.deps.config, platform === 'facebook' ? 'no-pages' : 'failed');
  for (const account of found.slice(0, 25)) await upsertAccount(call.deps.db, call.keys, call.me.id, platform, account, call.deps.now);
  return backToAccount(call.deps.config, 'connected');
};

const disconnect = async (call: Call): Promise<Response> => {
  const id = call.params[0] ?? '';
  const account = await openAccount(call.deps.db, call.keys, call.me.id, id);
  if (account === null) {
    // A row whose tokens no longer open (a changed key) is still the person's to delete.
    const exists = await call.deps.db.prepare('SELECT 1 AS here FROM social_account WHERE owner_id = ? AND id = ?').bind(call.me.id, id).first();
    if (exists === null) return notFound();
    await deleteAccountRow(call.deps.db, call.me.id, id);
    return json({ ok: true, revoked: false });
  }
  let revoked = false;
  const connector = connectorFor(call, account.platform);
  // Facebook's permission covers every Page the person connected: withdraw it only with the last one.
  const others = account.platform === 'facebook'
    ? await call.deps.db.prepare("SELECT COUNT(*) AS n FROM social_account WHERE owner_id = ? AND platform = 'facebook' AND id <> ?").bind(call.me.id, id).first<{ n: number }>()
    : null;
  if (connector !== null && (others === null || others.n === 0)) {
    try { revoked = await connector.revoke(account.tokens); } catch { revoked = false; }
  }
  await deleteAccountRow(call.deps.db, call.me.id, id);
  return json({ ok: true, revoked });
};

/* ── Files ───────────────────────────────────────────────────────────── */

const startMedia = async (call: Call): Promise<Response> => {
  const bucket = call.deps.bucket;
  if (bucket === undefined) return refuse(503, 'UNAVAILABLE', 'Files cannot be sent here yet.');
  const body = await jsonBody(call.request, 4096);
  const type = body?.['type'];
  const size = body?.['size'];
  if (!isSocialMediaType(type)) return refuse(415, 'UNSUPPORTED_MEDIA', 'Send a JPEG or PNG picture, or an MP4 video.');
  if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 1) return refuse(400, 'BAD_REQUEST', 'Say how large the file is.');
  if (size > SOCIAL_MAX_BYTES) return refuse(413, 'TOO_LARGE', 'That file is too large to post.');
  // A picture is read whole into memory by some connectors, so it is held to 8 MB (D-232).
  if (type.startsWith('image/') && size > SOCIAL_PICTURE_MAX_BYTES) return refuse(413, 'TOO_LARGE', 'That picture is too large to post. Pictures can be up to 8 MB.');
  const busyWords = 'Several files are already waiting to be posted. Try again later.';
  const busy = await call.deps.db.prepare('SELECT COUNT(*) AS n FROM social_media WHERE owner_id = ?').bind(call.me.id).first<{ n: number }>();
  if ((busy?.n ?? 0) >= MAX_WAITING_FILES) return refuse(429, 'TOO_MANY_FILES', busyWords);
  const id = newId();
  const key = mediaKey(call.me.id, id);
  const upload = await bucket.createMultipartUpload(key, { httpMetadata: { contentType: type } });
  // The count and the insert are one statement, so requests at the same moment cannot pass the limit together (D-232).
  const added = await call.deps.db.prepare(
    `INSERT INTO social_media (id, owner_id, r2_key, type, declared_bytes, r2_upload_id, status, created_at)
     SELECT ?1, ?2, ?3, ?4, ?5, ?6, 'uploading', ?7
      WHERE (SELECT COUNT(*) FROM social_media WHERE owner_id = ?2) < ?8`,
  ).bind(id, call.me.id, key, type, size, upload.uploadId, call.deps.now, MAX_WAITING_FILES).run();
  if (added.meta.changes !== 1) {
    await upload.abort().catch(() => undefined);
    return refuse(429, 'TOO_MANY_FILES', busyWords);
  }
  return json({ id, partBytes: SOCIAL_PART_BYTES }, 201);
};

async function ownUpload(call: Call): Promise<MediaRow | null> {
  const row = await getMedia(call.deps.db, call.me.id, call.params[0] ?? '');
  return row !== null && row.status === 'uploading' && row.r2_upload_id !== null ? row : null;
}

const putPart = async (call: Call): Promise<Response> => {
  const bucket = call.deps.bucket;
  const row = await ownUpload(call);
  if (bucket === undefined || row === null) return notFound();
  const parts = Math.ceil(row.declared_bytes / SOCIAL_PART_BYTES);
  const part = Number(call.params[1]);
  if (!Number.isInteger(part) || part < 1 || part > parts) return refuse(400, 'BAD_REQUEST', 'That part number is not in this file.');
  const bytes = await readCapped(call.request, SOCIAL_PART_BYTES);
  if (bytes === null) return refuse(413, 'TOO_LARGE', 'Send parts of at most 8 MB.');
  const expected = part < parts ? SOCIAL_PART_BYTES : row.declared_bytes - SOCIAL_PART_BYTES * (parts - 1);
  if (bytes.byteLength !== expected) return refuse(400, 'BAD_REQUEST', 'That part is not the size this file needs.');
  const uploaded = await bucket.resumeMultipartUpload(row.r2_key, row.r2_upload_id as string).uploadPart(part, bytes);
  return json({ partNumber: uploaded.partNumber, etag: uploaded.etag });
};

/** At most this many files waiting to be posted, an account (D-226). */
const MAX_WAITING_FILES = 10;

/** The first `count` bytes of a stored file, or fewer when it is shorter; the rest is not read. */
async function firstBytes(bucket: R2Bucket, key: string, count: number): Promise<Uint8Array> {
  const object = await bucket.get(key);
  if (object === null) return new Uint8Array(0);
  const reader = object.body.getReader();
  const head = new Uint8Array(count);
  let filled = 0;
  try {
    while (filled < count) {
      const { done, value } = await reader.read();
      if (done) break;
      const take = value.subarray(0, count - filled);
      head.set(take, filled);
      filled += take.byteLength;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return head.subarray(0, filled);
}

const completeMedia = async (call: Call): Promise<Response> => {
  const bucket = call.deps.bucket;
  const row = await ownUpload(call);
  if (bucket === undefined || row === null) return notFound();
  const body = await jsonBody(call.request, 64 * 1024);
  const list = body?.['parts'];
  if (!Array.isArray(list) || list.length !== Math.ceil(row.declared_bytes / SOCIAL_PART_BYTES)) return refuse(400, 'BAD_REQUEST', 'Some parts are missing.');
  const parts: R2UploadedPart[] = [];
  for (const item of list as unknown[]) {
    const p = item as { partNumber?: unknown; etag?: unknown } | null;
    if (p === null || typeof p !== 'object' || !Number.isInteger(p.partNumber) || typeof p.etag !== 'string' || p.etag.length > 200) {
      return refuse(400, 'BAD_REQUEST', 'Each part needs its number and etag.');
    }
    parts.push({ partNumber: p.partNumber as number, etag: p.etag });
  }
  const object = await bucket.resumeMultipartUpload(row.r2_key, row.r2_upload_id as string).complete(parts.sort((a, b) => a.partNumber - b.partNumber));
  if (object.size !== row.declared_bytes) {
    await deleteMedia(call.deps.db, bucket, { ...row, status: 'ready' });
    return refuse(400, 'BAD_REQUEST', 'The file did not arrive whole. Try again.');
  }
  // Its first bytes must be what its type says (D-232): a JPEG, a PNG or an MP4, whatever the request said.
  if (!isSocialMediaType(row.type) || !matchesSocialType(row.type, await firstBytes(bucket, row.r2_key, 12))) {
    await deleteMedia(call.deps.db, bucket, { ...row, status: 'ready' });
    return refuse(415, 'UNSUPPORTED_MEDIA', 'That file is not a JPEG or PNG picture or an MP4 video.');
  }
  await call.deps.db.prepare("UPDATE social_media SET status = 'ready', r2_upload_id = NULL WHERE owner_id = ? AND id = ?").bind(call.me.id, row.id).run();
  return json({ id: row.id }, 201);
};

const removeMedia = async (call: Call): Promise<Response> => {
  const row = await getMedia(call.deps.db, call.me.id, call.params[0] ?? '');
  if (row === null || call.deps.bucket === undefined) return notFound();
  await deleteMedia(call.deps.db, call.deps.bucket, row);
  return json({ ok: true });
};

/** Two hours: long enough for a platform to fetch a large video, short enough not to linger. */
export const MEDIA_URL_TTL_MS = 2 * 60 * 60_000;

export async function signedMediaUrl(config: AppConfig, keys: SocialKeys, mediaId: string, now: number): Promise<string> {
  const expires = now + MEDIA_URL_TTL_MS;
  const signature = await signMedia(keys, mediaId, expires);
  return `${config.appUrl}${SOCIAL_API}/media/${mediaId}/file?e=${String(expires)}&s=${signature}`;
}

/** The signed address: no session, as a platform's servers fetch it. The signature and its time are checked before any lookup. */
async function serveSignedMedia(request: Request, url: URL, deps: SocialDeps, settings: SocialSettings, id: string): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') return notFound();
  if (deps.bucket === undefined) return notFound();
  let keys: SocialKeys;
  try { keys = await socialKeys(settings.tokenKey); } catch { return notFound(); }
  const expires = Number(url.searchParams.get('e') ?? NaN);
  if (!await verifyMedia(keys, id, expires, url.searchParams.get('s') ?? '', deps.now)) return notFound();
  const row = await getMediaById(deps.db, id);
  if (row === null) return notFound();
  const object = await deps.bucket.get(row.r2_key);
  if (object === null) return notFound();
  return new Response(request.method === 'HEAD' ? null : object.body, {
    status: 200,
    headers: {
      'Content-Type': row.type,
      'Content-Length': String(object.size),
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': 'inline',
    },
  });
}

/* ── Posting ─────────────────────────────────────────────────────────── */

/** Opens the account's tokens, refreshing them when they are within five minutes of expiring. */
async function freshAccount(call: Call, connector: Connector, account: OpenAccount): Promise<ConnectedIdentity> {
  let tokens = account.tokens;
  if (tokens.expiresAt !== undefined && tokens.expiresAt - call.deps.now < 5 * 60_000) {
    const fresh = await connector.refresh(tokens);
    if (fresh === null) {
      if (tokens.expiresAt <= call.deps.now) throw new SocialError('RECONNECT', `Connect your ${PLATFORMS[account.platform].name} account again.`);
    } else {
      tokens = { ...fresh, ...(tokens.grantToken === undefined ? {} : { grantToken: tokens.grantToken }) };
      await saveTokens(call.deps.db, call.keys, call.me.id, account, tokens, call.deps.now);
    }
  }
  return { externalId: account.externalId, name: account.name, tokens };
}

function mediaFile(call: Call, row: MediaRow, publicUrl: string): MediaFile {
  const bucket = call.deps.bucket as R2Bucket;
  return {
    type: row.type,
    size: row.declared_bytes,
    publicUrl,
    stream: async () => {
      const object = await bucket.get(row.r2_key);
      if (object === null) throw new SocialError('FILE_GONE', 'The file is no longer here. Export it and try again.');
      return object.body;
    },
  };
}

async function record(call: Call, post: PostRow, outcome: unknown): Promise<PostRow> {
  if (outcome instanceof SocialError) {
    await updatePost(call.deps.db, call.me.id, post.id, { status: 'failed', code: outcome.code, message: outcome.message }, call.deps.now);
  } else if (typeof outcome === 'object' && outcome !== null && 'state' in outcome) {
    const done = outcome as PublishOutcome;
    await updatePost(call.deps.db, call.me.id, post.id, done.state === 'posted'
      ? { status: 'posted', postId: done.postId, url: done.url }
      : { status: 'processing', ref: done.ref }, call.deps.now);
  } else {
    // An unexpected error: a plain sentence of ours, nothing of the error's.
    await updatePost(call.deps.db, call.me.id, post.id, { status: 'failed', code: 'FAILED', message: 'It could not be posted. Try again later.' }, call.deps.now);
  }
  const after = await getPost(call.deps.db, call.me.id, post.id);
  if (after !== null && after.status !== 'processing') await releaseMedia(call.deps.db, call.deps.bucket, call.me.id, after.media_id);
  return after ?? post;
}

const createPosts = async (call: Call): Promise<Response> => {
  if (call.deps.bucket === undefined) return refuse(503, 'UNAVAILABLE', 'Posting is not available here yet.');
  const body = await jsonBody(call.request, 32 * 1024);
  if (body === null) return refuse(400, 'BAD_REQUEST', 'Send what to post, and where.');
  const caption = cleanText(body['caption'], CAPTION_MAX);
  const title = cleanText(body['title'], TITLE_MAX);
  if (caption === null) return refuse(400, 'TOO_LONG', `The words can be up to ${String(CAPTION_MAX)} characters.`);
  if (title === null) return refuse(400, 'TOO_LONG', `The title can be up to ${String(TITLE_MAX)} characters.`);
  const privacy = body['privacy'] === 'public' ? 'public' : body['privacy'] === undefined || body['privacy'] === 'private' ? 'private' : null;
  if (privacy === null) return refuse(400, 'BAD_REQUEST', 'Choose who can see it.');
  const ids = body['accountIds'];
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > 6 || ids.some((id) => typeof id !== 'string')) return refuse(400, 'BAD_REQUEST', 'Choose up to six accounts.');
  const media = await getMedia(call.deps.db, call.me.id, typeof body['mediaId'] === 'string' ? body['mediaId'] : '');
  if (media === null || media.status !== 'ready') return notFound();
  const opened: OpenAccount[] = [];
  for (const id of new Set(ids as string[])) {
    const account = await openAccount(call.deps.db, call.keys, call.me.id, id);
    if (account === null) return notFound();
    opened.push(account);
  }
  const input: PostInput = { caption, title: title === '' ? BRAND.watermark : title, privacy };
  const publicUrl = await signedMediaUrl(call.deps.config, call.keys, media.id, call.deps.now);
  const video = media.type.startsWith('video/');
  const rows: PostRow[] = [];
  for (const account of opened) {
    const row: PostRow = {
      id: newId(), owner_id: call.me.id, account_id: account.id, media_id: media.id, platform: account.platform, status: 'processing',
      caption: input.caption, title: input.title, privacy, external_ref: null, external_post_id: null, post_url: null, error_code: null, message: null,
      created_at: call.deps.now, updated_at: call.deps.now,
    };
    await insertPost(call.deps.db, row);
    rows.push(row);
  }
  const out: SocialPost[] = [];
  for (const [index, account] of opened.entries()) {
    const row = rows[index] as PostRow;
    const connector = connectorFor(call, account.platform);
    let outcome: unknown;
    try {
      if (connector === null) throw new SocialError('UNAVAILABLE', `${PLATFORMS[account.platform].name} is not available right now.`);
      const identity = await freshAccount(call, connector, account);
      const file = mediaFile(call, media, publicUrl);
      outcome = video ? await connector.publishVideo(identity, file, input) : await connector.publishImage(identity, file, input);
    } catch (error) {
      outcome = error;
    }
    out.push(toPost(await record(call, row, outcome)));
  }
  return json({ posts: out }, 201);
};

const getPostStatus = async (call: Call): Promise<Response> => {
  const found = await getPost(call.deps.db, call.me.id, call.params[0] ?? '');
  if (found === null) return notFound();
  if ((found.status !== 'processing' && found.status !== 'publishing') || found.external_ref === null) return json({ post: toPost(found) });
  /*
   * Asking X or Instagram how processing went publishes the post once it has
   * ended, so only the request that claims the row asks (D-232); a second
   * check at the same moment answers the state as it is. However the check
   * ends, the row leaves "publishing": posted, failed, or back to processing.
   */
  if (!await claimPost(call.deps.db, call.me.id, found.id, call.deps.now)) {
    const now = await getPost(call.deps.db, call.me.id, found.id);
    return json({ post: toPost(now ?? found) });
  }
  const row = found;
  const ref = found.external_ref;
  const account = await openAccount(call.deps.db, call.keys, call.me.id, row.account_id);
  const connector = account === null ? null : connectorFor(call, account.platform);
  let outcome: unknown;
  try {
    if (account === null || connector === null) throw new SocialError('UNAVAILABLE', 'That account is no longer connected.');
    const identity = await freshAccount(call, connector, account);
    outcome = await connector.checkPublish(identity, ref, { caption: row.caption ?? '', title: row.title ?? '', privacy: row.privacy });
  } catch (error) {
    outcome = error;
  }
  return json({ post: toPost(await record(call, row, outcome)) });
};

/* ── The table, and the guard in front of it ─────────────────────────── */

const ROUTES: readonly Route[] = [
  { method: 'GET', pattern: /^\/status$/, limit: API_LIMITS.socialRead, body: 'none', handler: status },
  { method: 'GET', pattern: /^\/accounts$/, limit: API_LIMITS.socialRead, body: 'none', handler: accounts },
  { method: 'POST', pattern: /^\/connect\/([a-z]+)$/, limit: API_LIMITS.socialConnect, body: 'none', handler: connect },
  { method: 'GET', pattern: /^\/callback\/([a-z]+)$/, limit: API_LIMITS.socialConnect, body: 'none', navigation: true, handler: callback },
  { method: 'DELETE', pattern: new RegExp(`^/accounts/${ID}$`), limit: API_LIMITS.socialWrite, body: 'none', handler: disconnect },
  { method: 'POST', pattern: /^\/media$/, limit: API_LIMITS.socialWrite, body: 'json', handler: startMedia },
  { method: 'PUT', pattern: new RegExp(`^/media/${ID}/parts/(\\d{1,3})$`), limit: API_LIMITS.socialUpload, body: 'bytes', handler: putPart },
  { method: 'POST', pattern: new RegExp(`^/media/${ID}/complete$`), limit: API_LIMITS.socialWrite, body: 'json', handler: completeMedia },
  { method: 'DELETE', pattern: new RegExp(`^/media/${ID}$`), limit: API_LIMITS.socialWrite, body: 'none', handler: removeMedia },
  { method: 'POST', pattern: /^\/posts$/, limit: API_LIMITS.socialPost, body: 'json', handler: createPosts },
  { method: 'GET', pattern: new RegExp(`^/posts/${ID}$`), limit: API_LIMITS.socialRead, body: 'none', handler: getPostStatus },
];

const SIGNED_FILE = new RegExp(`^/media/${ID}/file$`);

/** Answers a path under /api/social, or null for any other path. */
export async function handleSocialApi(request: Request, path: string, deps: SocialDeps): Promise<Response | null> {
  if (path !== SOCIAL_API && !path.startsWith(`${SOCIAL_API}/`)) return null;
  const settings = deps.settings;
  // Switched off: nothing here exists, for anyone.
  if (settings === null) return notFound();
  const url = new URL(request.url);
  const rest = path.slice(SOCIAL_API.length);
  const signed = SIGNED_FILE.exec(rest);
  if (signed !== null) return serveSignedMedia(request, url, deps, settings, signed[1] ?? '');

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
  const session = await deps.auth.api.getSession({ headers: request.headers });
  if (session === null) return known ? refuse(401, 'UNAUTHORIZED', 'Sign in first.') : notFound();
  // Someone not on the testers' list is told the same as when it is off.
  if (!mayUse(settings, session.user.email)) return notFound();
  if (route === null) return known ? refuse(405, 'METHOD_NOT_ALLOWED', 'Not like that.') : notFound();
  if (route.method !== 'GET' && route.navigation !== true && !fromSite(request, deps.config, route.body)) {
    return refuse(403, 'FORBIDDEN', 'Changes come from the site only.');
  }
  const verdict = await takeApiAllowance(deps.db, route.limit, session.user.id, deps.now);
  if (!verdict.allowed) {
    return json({ code: 'TOO_MANY_REQUESTS', message: 'Too many tries. Wait a minute, then try again.' }, 429, { 'Retry-After': String(verdict.retryAfterSeconds) });
  }
  let keys: SocialKeys;
  try {
    keys = await socialKeys(settings.tokenKey);
  } catch {
    // A missing or malformed key is the owner's to fix; to everyone else it is off.
    console.error('Social posting: SOCIAL_TOKEN_KEY is not usable.');
    return notFound();
  }
  return route.handler({ request, url, deps, settings, keys, me: { id: session.user.id, email: session.user.email }, sessionId: session.session.id, params });
}
