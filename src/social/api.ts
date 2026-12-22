import { explain, type Outcome } from '@/account/api';
import {
  SOCIAL_API, SOCIAL_MAX_BYTES, SOCIAL_PART_BYTES, isPlatformId, isSocialMediaType,
  type PlatformId, type SocialAccount, type SocialPost, type SocialStatus,
} from './rules';

/**
 * Posting to connected social media accounts (D-226): the page's calls to the
 * Worker's `/api/social` (server/social/routes.ts). Switched off until the
 * owner turns it on: `socialStatus()` is then null and nothing is shown. The
 * browser never sees a platform's token; it sees account names only.
 */

async function send<T>(path: string, init: RequestInit = {}): Promise<Outcome<T>> {
  if (!navigator.onLine) return { ok: false, status: 0, code: 'OFFLINE', message: 'You are offline. Connect to the internet and try again.' };
  let response: Response;
  try {
    const headers = new Headers(init.headers);
    headers.set('Accept', 'application/json');
    response = await fetch(path, { credentials: 'same-origin', ...init, headers });
  } catch {
    return { ok: false, status: 0, code: 'NETWORK', message: explain(0, 'NETWORK') };
  }
  let body: unknown;
  try { body = await response.json(); } catch { body = null; }
  if (!response.ok) {
    const said = typeof body === 'object' && body !== null ? body as { code?: unknown; message?: unknown } : {};
    const code = typeof said.code === 'string' ? said.code : '';
    const message = response.status < 500 && typeof said.message === 'string' ? said.message : explain(response.status, code);
    return { ok: false, status: response.status, code, message };
  }
  return { ok: true, data: body as T };
}

const jsonInit = (method: string, body: unknown): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

/** Whether posting is on for this person, and which platforms; null when it is off (the server answers 404) or unreachable. */
export async function socialStatus(): Promise<SocialStatus | null> {
  const result = await send<{ on?: unknown; platforms?: unknown }>(`${SOCIAL_API}/status`);
  if (!result.ok || result.data.on !== true || !Array.isArray(result.data.platforms)) return null;
  return { on: true, platforms: result.data.platforms.filter(isPlatformId) };
}

export async function connectedAccounts(): Promise<Outcome<SocialAccount[]>> {
  const result = await send<{ accounts: SocialAccount[] }>(`${SOCIAL_API}/accounts`);
  return result.ok ? { ok: true, data: result.data.accounts.filter((a) => isPlatformId(a.platform)) } : result;
}

/** Sends the browser to the platform to allow the app; it comes back to the account page. */
export async function connect(platform: PlatformId): Promise<{ readonly message: string } | null> {
  const result = await send<{ url: string }>(`${SOCIAL_API}/connect/${platform}`, { method: 'POST' });
  if (!result.ok) return { message: result.message };
  location.assign(result.data.url);
  return null;
}

export function disconnect(id: string): Promise<Outcome<{ ok: true; revoked: boolean }>> {
  return send(`${SOCIAL_API}/accounts/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

/** Sends an exported file up in 8 MB parts, as cloud save does; its id, to post it. */
export async function uploadForPosting(file: Blob, onProgress?: (fraction: number) => void): Promise<Outcome<{ id: string }>> {
  const type = file.type === 'image/jpg' ? 'image/jpeg' : file.type;
  if (!isSocialMediaType(type)) return { ok: false, status: 415, code: 'UNSUPPORTED_MEDIA', message: 'Only JPEG and PNG pictures and MP4 videos can be posted.' };
  if (file.size > SOCIAL_MAX_BYTES) return { ok: false, status: 413, code: 'TOO_LARGE', message: 'That file is too large to post.' };
  const started = await send<{ id: string }>(`${SOCIAL_API}/media`, jsonInit('POST', { type, size: file.size }));
  if (!started.ok) return started;
  const id = started.data.id;
  const parts: { partNumber: number; etag: string }[] = [];
  for (let at = 0, n = 1; at < file.size; at += SOCIAL_PART_BYTES, n += 1) {
    const put = await send<{ partNumber: number; etag: string }>(`${SOCIAL_API}/media/${id}/parts/${String(n)}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: file.slice(at, at + SOCIAL_PART_BYTES),
    });
    if (!put.ok) {
      void send(`${SOCIAL_API}/media/${id}`, { method: 'DELETE' });
      return put;
    }
    parts.push(put.data);
    onProgress?.(Math.min(1, (at + SOCIAL_PART_BYTES) / file.size));
  }
  const done = await send<{ id: string }>(`${SOCIAL_API}/media/${id}/complete`, jsonInit('POST', { parts }));
  return done.ok ? { ok: true, data: { id } } : done;
}

export type PostRequest = {
  readonly mediaId: string;
  readonly accountIds: readonly string[];
  readonly caption: string;
  readonly title?: string;
  readonly privacy: 'public' | 'private';
};

export async function post(request: PostRequest): Promise<Outcome<SocialPost[]>> {
  const result = await send<{ posts: SocialPost[] }>(`${SOCIAL_API}/posts`, jsonInit('POST', request));
  return result.ok ? { ok: true, data: result.data.posts } : result;
}

/** Asks how a post is going, every few seconds while the platform is processing it, for up to ten minutes. */
export async function waitForPost(id: string, wait = (ms: number) => new Promise((done) => { setTimeout(done, ms); })): Promise<Outcome<SocialPost>> {
  for (let tries = 0; tries < 120; tries += 1) {
    const result = await send<{ post: SocialPost }>(`${SOCIAL_API}/posts/${encodeURIComponent(id)}`);
    if (!result.ok) return result;
    if (result.data.post.status !== 'processing') return { ok: true, data: result.data.post };
    await wait(5000);
  }
  return { ok: false, status: 0, code: 'STILL_PROCESSING', message: 'The platform is still working on it. Check your account there in a little while.' };
}
