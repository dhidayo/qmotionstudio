import { AVATAR_MAX_BYTES, AVATAR_SIDE, avatarKey, isAvatarType, sniffImage, type AvatarType } from '../../src/account/profileRules';
import { recordAudit } from '../audit';
import { readCapped } from '../cloud/routes';
import type { D1Database, R2Bucket } from '../env';
import { storeAvatar } from './routes';

/**
 * The Google account picture, copied once (D-212).
 *
 * The site loads no images from other companies, so a Google picture is
 * never shown from Google. Instead, when someone signs in with Google and has
 * no picture of their own yet, the Worker fetches their Google picture once,
 * checks it as strictly as an upload, and keeps it in R2 as their picture
 * (`storeAvatar`, the upload's own path). The browser only ever loads it from
 * this site. Once the person uploads or removes a picture, or a Google one
 * has been copied, it is never copied again (`avatar_source`).
 *
 * The fetch is the only one the Worker makes to an address it is handed, so
 * it is held tightly: HTTPS only, Google's profile-photo host only (no port,
 * no user name), no redirects except to that same host, a WebP, PNG or JPEG
 * as the upload takes, at most the upload's size, and five seconds in all.
 * It runs after the sign-in has answered (`waitUntil`), and a failure is
 * logged as a plain reason, never with the address or the account's email.
 */

/** The hosts Google serves profile photos from. Exact names: a look-alike or a subdomain is refused. */
export const GOOGLE_PICTURE_HOSTS: readonly string[] = ['lh3.googleusercontent.com'];
/** The whole fetch, redirects and body included. */
export const GOOGLE_PICTURE_TIMEOUT_MS = 5000;
/** Redirects followed, each to an allowed host again. */
const MAX_REDIRECTS = 2;

export type PictureFetch = (input: string, init: RequestInit) => Promise<Response>;

/** The address as a URL Google's photo host serves over HTTPS, or null for anything else. */
export function googlePictureUrl(input: unknown): URL | null {
  if (typeof input !== 'string' || input.length > 2048) return null;
  let url: URL;
  try { url = new URL(input); } catch { return null; }
  if (url.protocol !== 'https:' || url.port !== '' || url.username !== '' || url.password !== '') return null;
  return GOOGLE_PICTURE_HOSTS.includes(url.hostname) ? url : null;
}

/** Asks Google for the picture at the avatar's own size (`=s96-c` becomes `=s256-c`), so it is small. */
export function sizedPictureUrl(url: URL): URL {
  const sized = new URL(url);
  if (/=s\d{1,4}(-c)?$/.test(sized.pathname)) sized.pathname = sized.pathname.replace(/=s\d{1,4}(-c)?$/, `=s${String(AVATAR_SIDE)}-c`);
  return sized;
}

export type FetchedPicture =
  | { readonly ok: true; readonly bytes: Uint8Array; readonly type: AvatarType }
  | { readonly ok: false; readonly reason: 'address' | 'redirect' | 'status' | 'type' | 'size' | 'not-an-image' | 'network' };

/** Fetches and checks a Google profile picture, or says plainly why not. */
export async function fetchGooglePicture(fetcher: PictureFetch, address: unknown, timeoutMs = GOOGLE_PICTURE_TIMEOUT_MS): Promise<FetchedPicture> {
  const first = googlePictureUrl(address);
  if (first === null) return { ok: false, reason: 'address' };
  let url = sizedPictureUrl(first);
  const controller = new AbortController();
  const timer = setTimeout(() => { controller.abort(); }, timeoutMs);
  try {
    for (let hops = 0; ; hops += 1) {
      const response = await fetcher(url.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: { Accept: 'image/webp,image/png,image/jpeg' },
      });
      if (response.status >= 300 && response.status < 400) {
        await response.body?.cancel();
        const location = response.headers.get('Location');
        let next: URL | null = null;
        if (location !== null) {
          try { next = googlePictureUrl(new URL(location, url).toString()); } catch { next = null; }
        }
        if (next === null || hops >= MAX_REDIRECTS) return { ok: false, reason: 'redirect' };
        url = next;
        continue;
      }
      if (response.status !== 200) {
        await response.body?.cancel();
        return { ok: false, reason: 'status' };
      }
      const type = (response.headers.get('Content-Type') ?? '').toLowerCase().split(';')[0]?.trim() ?? '';
      if (!isAvatarType(type)) {
        await response.body?.cancel();
        return { ok: false, reason: 'type' };
      }
      const bytes = await readCapped(response, AVATAR_MAX_BYTES);
      if (bytes === null) return { ok: false, reason: 'size' };
      // As an upload: the first bytes must be the picture the header says.
      if (sniffImage(bytes) !== type) return { ok: false, reason: 'not-an-image' };
      return { ok: true, bytes, type };
    }
  } catch {
    return { ok: false, reason: 'network' };
  } finally {
    clearTimeout(timer);
  }
}

/** The `picture` claim of a Google ID token, read without checking it: only an address to check above. */
export function pictureFromIdToken(idToken: unknown): string | null {
  if (typeof idToken !== 'string') return null;
  const payload = idToken.split('.')[1];
  if (payload === undefined || payload.length > 16384) return null;
  try {
    const text = atob(payload.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(payload.length / 4) * 4, '='));
    const claims = JSON.parse(text) as unknown;
    const picture = typeof claims === 'object' && claims !== null ? (claims as { picture?: unknown }).picture : undefined;
    return typeof picture === 'string' ? picture : null;
  } catch {
    return null;
  }
}

export type ImportDeps = {
  readonly db: D1Database;
  readonly bucket: R2Bucket | undefined;
  readonly fetch: PictureFetch;
  readonly now: number;
  readonly timeoutMs?: number;
};

export type ImportOutcome = 'imported' | 'chosen' | 'has-picture' | 'no-user' | 'no-picture' | 'unavailable' | Exclude<FetchedPicture, { ok: true }>['reason'];

/**
 * Copies the account's Google picture as its own, if nothing has been decided
 * about its picture yet. Called after a Google sign-in only (server/auth.ts).
 */
export async function importGooglePicture(deps: ImportDeps, userId: string): Promise<ImportOutcome> {
  if (deps.bucket === undefined) return 'unavailable';
  const row = await deps.db
    .prepare('SELECT u.image AS image, s.source AS source FROM "user" u LEFT JOIN avatar_source s ON s.user_id = u.id WHERE u.id = ?')
    .bind(userId).first<{ image: string | null; source: string | null }>();
  if (row === null) return 'no-user';
  // Uploaded, removed, or copied already: the person's choice stands.
  if (row.source !== null) return 'chosen';
  if (avatarKey(row.image) !== null) return 'has-picture';
  // The picture from Google's own answer at this sign-in; or the one Google left in `image` at sign-up.
  const account = await deps.db
    .prepare("SELECT idToken FROM account WHERE userId = ? AND providerId = 'google' ORDER BY updatedAt DESC LIMIT 1")
    .bind(userId).first<{ idToken: string | null }>();
  const address = pictureFromIdToken(account?.idToken) ?? row.image;
  if (address === null || address === '') return 'no-picture';
  const fetched = await fetchGooglePicture(deps.fetch, address, deps.timeoutMs);
  if (!fetched.ok) return fetched.reason;
  const stored = await storeAvatar(deps.db, deps.bucket, userId, fetched.bytes, fetched.type, deps.now, 'google');
  if (stored === null) return 'chosen';
  await recordAudit(deps.db, {
    action: 'account.avatar.imported', actorId: userId, targetType: 'user', targetId: userId,
    detail: { from: 'google', bytes: fetched.bytes.byteLength },
  }, deps.now);
  return 'imported';
}
