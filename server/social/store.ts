import type { PlatformId, PostStatus, SocialAccount, SocialMediaType, SocialPost } from '../../src/social/rules';
import type { D1Database, R2Bucket } from '../env';
import { CONNECTORS } from './connectors';
import type { Fetch, Tokens } from './connector';
import { seal, sha256Hex, socialKeys, unseal, type SocialKeys } from './crypto';
import type { SocialSettings } from './settings';

/**
 * Posting to social media's rows (D-226): every query is keyed by the owner,
 * so no id from the browser reaches another person's accounts, files or
 * posts. Tokens are sealed here and opened here only, and never leave the
 * Worker.
 */

/** A connection in progress is good for ten minutes. */
export const STATE_TTL_MS = 10 * 60_000;
/** A file not used by a post still being processed is deleted after an hour, every file after a day. */
export const MEDIA_IDLE_MS = 60 * 60_000;
export const MEDIA_MAX_AGE_MS = 24 * 60 * 60_000;
/** A post's record (no words, no file) is kept for 30 days, so the page can say how it went. */
export const POST_KEEP_MS = 30 * 24 * 60 * 60_000;

export function newId(): string {
  return [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export const tokenContext = (ownerId: string, platform: PlatformId, externalId: string): string => `tokens:${ownerId}:${platform}:${externalId}`;
export const stateContext = (ownerId: string, platform: PlatformId): string => `state:${ownerId}:${platform}`;
export const mediaKey = (ownerId: string, id: string): string => `social/${ownerId}/${id}`;

/* ── Connections in progress ─────────────────────────────────────────── */

export async function saveState(
  db: D1Database, keys: SocialKeys, input: { state: string; ownerId: string; sessionId: string; platform: PlatformId; verifier: string; now: number },
): Promise<void> {
  await db.prepare('DELETE FROM social_oauth_state WHERE expires_at < ?').bind(input.now).run();
  await db.prepare('INSERT INTO social_oauth_state (state_hash, owner_id, session_hash, platform, verifier, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(await sha256Hex(input.state), input.ownerId, await sha256Hex(input.sessionId), input.platform,
      await seal(keys, input.verifier, stateContext(input.ownerId, input.platform)), input.now + STATE_TTL_MS)
    .run();
}

/**
 * Takes a state once: it is deleted whether or not it matches, and is
 * accepted only for the same account, the same session and the same platform,
 * inside its ten minutes. The PKCE verifier, or null.
 */
export async function takeState(
  db: D1Database, keys: SocialKeys, input: { state: string; ownerId: string; sessionId: string; platform: PlatformId; now: number },
): Promise<string | null> {
  if (input.state.length < 20 || input.state.length > 200) return null;
  const row = await db.prepare('DELETE FROM social_oauth_state WHERE state_hash = ? RETURNING owner_id, session_hash, platform, verifier, expires_at')
    .bind(await sha256Hex(input.state))
    .first<{ owner_id: string; session_hash: string; platform: string; verifier: string; expires_at: number }>();
  if (row === null) return null;
  if (row.owner_id !== input.ownerId || row.platform !== input.platform || row.expires_at < input.now) return null;
  if (row.session_hash !== await sha256Hex(input.sessionId)) return null;
  return unseal(keys, row.verifier, stateContext(input.ownerId, input.platform));
}

/* ── Connected accounts ──────────────────────────────────────────────── */

type AccountRow = { id: string; owner_id: string; platform: PlatformId; external_id: string; name: string; tokens: string; created_at: number };

export type OpenAccount = { readonly id: string; readonly platform: PlatformId; readonly externalId: string; readonly name: string; readonly tokens: Tokens };

export async function upsertAccount(
  db: D1Database, keys: SocialKeys, ownerId: string, platform: PlatformId, account: { externalId: string; name: string; tokens: Tokens }, now: number,
): Promise<void> {
  const sealed = await seal(keys, JSON.stringify(account.tokens), tokenContext(ownerId, platform, account.externalId));
  await db.prepare(
    `INSERT INTO social_account (id, owner_id, platform, external_id, name, tokens, token_expires_at, created_at, updated_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8)
     ON CONFLICT(owner_id, platform, external_id) DO UPDATE SET name = ?5, tokens = ?6, token_expires_at = ?7, updated_at = ?8`,
  ).bind(newId(), ownerId, platform, account.externalId, account.name.slice(0, 200), sealed, account.tokens.expiresAt ?? null, now).run();
}

export async function listAccounts(db: D1Database, ownerId: string): Promise<SocialAccount[]> {
  const rows = await db.prepare('SELECT id, platform, name, created_at FROM social_account WHERE owner_id = ? ORDER BY created_at')
    .bind(ownerId).all<{ id: string; platform: PlatformId; name: string; created_at: number }>();
  return rows.results.map((row) => ({ id: row.id, platform: row.platform, name: row.name, connectedAt: row.created_at }));
}

/** One of the owner's accounts with its tokens opened, or null (another person's, or none). */
export async function openAccount(db: D1Database, keys: SocialKeys, ownerId: string, id: string): Promise<OpenAccount | null> {
  const row = await db.prepare('SELECT id, owner_id, platform, external_id, name, tokens, created_at FROM social_account WHERE owner_id = ? AND id = ?')
    .bind(ownerId, id).first<AccountRow>();
  if (row === null) return null;
  const plain = await unseal(keys, row.tokens, tokenContext(ownerId, row.platform, row.external_id));
  if (plain === null) return null;
  return { id: row.id, platform: row.platform, externalId: row.external_id, name: row.name, tokens: JSON.parse(plain) as Tokens };
}

export async function saveTokens(db: D1Database, keys: SocialKeys, ownerId: string, account: OpenAccount, tokens: Tokens, now: number): Promise<void> {
  const sealed = await seal(keys, JSON.stringify(tokens), tokenContext(ownerId, account.platform, account.externalId));
  await db.prepare('UPDATE social_account SET tokens = ?, token_expires_at = ?, updated_at = ? WHERE owner_id = ? AND id = ?')
    .bind(sealed, tokens.expiresAt ?? null, now, ownerId, account.id).run();
}

export async function deleteAccountRow(db: D1Database, ownerId: string, id: string): Promise<void> {
  await db.batch([
    db.prepare('DELETE FROM social_post WHERE owner_id = ? AND account_id = ?').bind(ownerId, id),
    db.prepare('DELETE FROM social_account WHERE owner_id = ? AND id = ?').bind(ownerId, id),
  ]);
}

/* ── Files to post ───────────────────────────────────────────────────── */

export type MediaRow = { id: string; owner_id: string; r2_key: string; type: SocialMediaType; declared_bytes: number; r2_upload_id: string | null; status: 'uploading' | 'ready'; created_at: number };

export async function getMedia(db: D1Database, ownerId: string, id: string): Promise<MediaRow | null> {
  return db.prepare('SELECT * FROM social_media WHERE owner_id = ? AND id = ?').bind(ownerId, id).first<MediaRow>();
}

/** For the signed address only, which carries no session: the id is checked by its signature first. */
export async function getMediaById(db: D1Database, id: string): Promise<MediaRow | null> {
  return db.prepare("SELECT * FROM social_media WHERE id = ? AND status = 'ready'").bind(id).first<MediaRow>();
}

export async function deleteMedia(db: D1Database, bucket: R2Bucket, row: MediaRow): Promise<void> {
  if (row.status === 'uploading' && row.r2_upload_id !== null) {
    try { await bucket.resumeMultipartUpload(row.r2_key, row.r2_upload_id).abort(); } catch { /* already gone */ }
  }
  await bucket.delete(row.r2_key);
  await db.prepare('DELETE FROM social_media WHERE owner_id = ? AND id = ?').bind(row.owner_id, row.id).run();
}

/** Deletes a file once no post is still using it. */
export async function releaseMedia(db: D1Database, bucket: R2Bucket | undefined, ownerId: string, mediaId: string | null): Promise<void> {
  if (mediaId === null || bucket === undefined) return;
  const busy = await db.prepare("SELECT 1 AS busy FROM social_post WHERE owner_id = ? AND media_id = ? AND status IN ('processing', 'publishing') LIMIT 1").bind(ownerId, mediaId).first();
  if (busy !== null) return;
  const row = await getMedia(db, ownerId, mediaId);
  if (row !== null) await deleteMedia(db, bucket, row);
}

/* ── Posts ───────────────────────────────────────────────────────────── */

/**
 * A post's state as stored: the person's three, and `publishing`, held by
 * the one status check that claimed a post whose processing has ended and
 * is publishing it now (D-232), so two checks never publish it twice.
 */
export type StoredPostStatus = PostStatus | 'publishing';

/** A claim older than this is taken to have died with its request, and may be claimed again. */
export const PUBLISH_CLAIM_MS = 15 * 60_000;

export type PostRow = {
  id: string; owner_id: string; account_id: string; media_id: string | null; platform: PlatformId; status: StoredPostStatus;
  caption: string | null; title: string | null; privacy: 'public' | 'private'; external_ref: string | null;
  external_post_id: string | null; post_url: string | null; error_code: string | null; message: string | null; created_at: number; updated_at: number;
};

export function toPost(row: PostRow): SocialPost {
  // Publishing is still on its way, as far as the person is concerned.
  return { id: row.id, platform: row.platform, status: row.status === 'publishing' ? 'processing' : row.status, url: row.post_url, message: row.message };
}

export async function getPost(db: D1Database, ownerId: string, id: string): Promise<PostRow | null> {
  return db.prepare('SELECT * FROM social_post WHERE owner_id = ? AND id = ?').bind(ownerId, id).first<PostRow>();
}

/**
 * Claims a post whose processing may have ended, for the one request that
 * will publish it (D-232): true only for the request whose update changed the
 * row. Every other request leaves it alone and answers its current state. A
 * claim left by a request that died is taken again after `PUBLISH_CLAIM_MS`.
 */
export async function claimPost(db: D1Database, ownerId: string, id: string, now: number): Promise<boolean> {
  const claimed = await db.prepare(
    `UPDATE social_post SET status = 'publishing', updated_at = ?1
      WHERE id = ?2 AND owner_id = ?3 AND (status = 'processing' OR (status = 'publishing' AND updated_at < ?4))`,
  ).bind(now, id, ownerId, now - PUBLISH_CLAIM_MS).run();
  return claimed.meta.changes === 1;
}

export async function insertPost(db: D1Database, row: Omit<PostRow, 'external_ref' | 'external_post_id' | 'post_url' | 'error_code' | 'message' | 'updated_at'>): Promise<void> {
  await db.prepare(
    `INSERT INTO social_post (id, owner_id, account_id, media_id, platform, status, caption, title, privacy, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(row.id, row.owner_id, row.account_id, row.media_id, row.platform, row.status, row.caption, row.title, row.privacy, row.created_at, row.created_at).run();
}

export type PostChange =
  | { readonly status: 'processing'; readonly ref: string }
  | { readonly status: 'posted'; readonly postId: string; readonly url: string | null }
  | { readonly status: 'failed'; readonly code: string; readonly message: string };

/** Records how a post went; once it is done, its words are cleared. */
export async function updatePost(db: D1Database, ownerId: string, id: string, change: PostChange, now: number): Promise<void> {
  if (change.status === 'processing') {
    // Back to processing, which also gives up a claim to publish it (D-232).
    await db.prepare("UPDATE social_post SET status = 'processing', external_ref = ?, updated_at = ? WHERE owner_id = ? AND id = ?").bind(change.ref, now, ownerId, id).run();
  } else if (change.status === 'posted') {
    await db.prepare("UPDATE social_post SET status = 'posted', external_post_id = ?, post_url = ?, caption = NULL, title = NULL, updated_at = ? WHERE owner_id = ? AND id = ?")
      .bind(change.postId, change.url, now, ownerId, id).run();
  } else {
    await db.prepare("UPDATE social_post SET status = 'failed', error_code = ?, message = ?, caption = NULL, title = NULL, updated_at = ? WHERE owner_id = ? AND id = ?")
      .bind(change.code, change.message, now, ownerId, id).run();
  }
}

/* ── Going with the account, and the daily job ───────────────────────── */

export type ForgetDeps = {
  readonly db: D1Database;
  readonly bucket: R2Bucket | undefined;
  /** Null when posting is off: rows and files are still deleted, nothing is revoked. */
  readonly settings: SocialSettings | null;
  readonly fetch: Fetch;
};

/**
 * Everything an account kept here (D-226), when the person's own account is
 * deleted: access withdrawn at each platform where it can be (best effort: a
 * platform that does not answer does not stop the deletion), then the tokens,
 * the connections in progress, the posts and the files.
 */
export async function forgetSocialOf(deps: ForgetDeps, ownerId: string): Promise<{ accounts: number; revoked: number }> {
  const rows = await deps.db.prepare('SELECT id, owner_id, platform, external_id, name, tokens, created_at FROM social_account WHERE owner_id = ?')
    .bind(ownerId).all<AccountRow>();
  let revoked = 0;
  if (deps.settings !== null && rows.results.length > 0) {
    const keys = await socialKeys(deps.settings.tokenKey).catch(() => null);
    for (const row of rows.results) {
      if (keys === null) break;
      const credentials = deps.settings.platforms[row.platform];
      if (credentials === undefined) continue;
      const plain = await unseal(keys, row.tokens, tokenContext(ownerId, row.platform, row.external_id));
      if (plain === null) continue;
      try {
        if (await CONNECTORS[row.platform](credentials, deps.fetch).revoke(JSON.parse(plain) as Tokens)) revoked += 1;
      } catch { /* the deletion goes ahead */ }
    }
  }
  const media = await deps.db.prepare('SELECT * FROM social_media WHERE owner_id = ?').bind(ownerId).all<MediaRow>();
  if (deps.bucket !== undefined) for (const row of media.results) await deleteMedia(deps.db, deps.bucket, row);
  await deps.db.batch([
    deps.db.prepare('DELETE FROM social_account WHERE owner_id = ?').bind(ownerId),
    deps.db.prepare('DELETE FROM social_oauth_state WHERE owner_id = ?').bind(ownerId),
    deps.db.prepare('DELETE FROM social_post WHERE owner_id = ?').bind(ownerId),
    deps.db.prepare('DELETE FROM social_media WHERE owner_id = ?').bind(ownerId),
  ]);
  return { accounts: rows.results.length, revoked };
}

export type SocialJobReport = { readonly socialFilesDeleted: number; readonly socialPostsCleared: number };

/**
 * The daily job's part (D-226): files not used by a post still processing go
 * after an hour, every file after a day; stale connections in progress go;
 * posts still "processing" after a day are marked failed; and post records
 * older than 30 days are deleted.
 */
export async function runDailySocialJobs(db: D1Database, bucket: R2Bucket | undefined, now: number): Promise<SocialJobReport> {
  await db.prepare('DELETE FROM social_oauth_state WHERE expires_at < ?').bind(now).run();
  await db.prepare("UPDATE social_post SET status = 'failed', error_code = 'TIMED_OUT', message = 'The platform took too long to take it.', caption = NULL, title = NULL, updated_at = ? WHERE status IN ('processing', 'publishing') AND created_at < ?")
    .bind(now, now - MEDIA_MAX_AGE_MS).run();
  const old = await db.prepare(
    `SELECT * FROM social_media m WHERE m.created_at < ?1
       OR (m.created_at < ?2 AND NOT EXISTS (SELECT 1 FROM social_post p WHERE p.owner_id = m.owner_id AND p.media_id = m.id AND p.status IN ('processing', 'publishing')))`,
  ).bind(now - MEDIA_MAX_AGE_MS, now - MEDIA_IDLE_MS).all<MediaRow>();
  let deleted = 0;
  for (const row of old.results) {
    if (bucket !== undefined) await deleteMedia(db, bucket, row);
    else await db.prepare('DELETE FROM social_media WHERE id = ?').bind(row.id).run();
    deleted += 1;
  }
  const cleared = await db.prepare('DELETE FROM social_post WHERE updated_at < ?').bind(now - POST_KEEP_MS).run();
  return { socialFilesDeleted: deleted, socialPostsCleared: cleared.meta.changes };
}
