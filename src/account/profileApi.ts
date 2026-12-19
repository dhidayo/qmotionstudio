import { answerProblem, explain, thrownProblem, type Outcome } from './api';
import { AVATAR_PATH, AVATAR_SIDE, PROFILE_PATH } from './profileRules';

/**
 * The profile's calls (D-204): the display name and the picture, to the
 * Worker's `/api/account` (server/account/routes.ts). Every failure is one
 * plain sentence, from the server's own message where it gave one.
 */

async function send<T>(path: string, init: RequestInit): Promise<Outcome<T>> {
  if (!navigator.onLine) return { ok: false, status: 0, code: 'OFFLINE', message: explain(0, 'OFFLINE') };
  let response: Response;
  try {
    const headers = new Headers(init.headers);
    headers.set('Accept', 'application/json');
    response = await fetch(path, { credentials: 'same-origin', ...init, headers });
  } catch {
    const thrown = thrownProblem(navigator.onLine);
    return { ok: false, status: thrown.status, code: thrown.code, message: explain(thrown.status, thrown.code) };
  }
  const problem = answerProblem({
    ok: response.ok, status: response.status, contentType: response.headers.get('Content-Type') ?? '', redirected: response.redirected, url: response.url,
  }, location.origin, import.meta.env.DEV);
  if (problem !== null) return { ok: false, status: problem.status, code: problem.code, message: explain(problem.status, problem.code) };
  let body: unknown;
  try { body = await response.json(); } catch { body = null; }
  if (!response.ok) {
    const said = typeof body === 'object' && body !== null ? body as { code?: unknown; message?: unknown } : {};
    const code = typeof said.code === 'string' ? said.code : '';
    // The server's own words for what it refused (a name too long, a picture too large); the shared ones otherwise.
    const own = response.status === 400 || response.status === 413 || response.status === 415;
    const message = own && typeof said.message === 'string' ? said.message : explain(response.status, code);
    return { ok: false, status: response.status, code, message };
  }
  return { ok: true, data: body as T };
}

/** Where the current picture came from (D-212): uploaded here, copied from the Google account, or none. */
export function pictureSource(): Promise<Outcome<{ ok: true; picture: 'upload' | 'google' | null }>> {
  return send(PROFILE_PATH, { method: 'GET' });
}

export function saveName(name: string): Promise<Outcome<{ ok: true; name: string }>> {
  return send(PROFILE_PATH, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) });
}

export function uploadAvatar(picture: Blob): Promise<Outcome<{ ok: true; image: string }>> {
  return send(AVATAR_PATH, { method: 'PUT', headers: { 'Content-Type': picture.type }, body: picture });
}

export function removeAvatar(): Promise<Outcome<{ ok: true; image: null }>> {
  return send(AVATAR_PATH, { method: 'DELETE' });
}

/**
 * The square to cut from a `width` by `height` picture so it fills the
 * avatar's circle: the middle of it, as large as fits (CSS `object-fit:
 * cover`).
 */
export function coverSquare(width: number, height: number): { readonly sx: number; readonly sy: number; readonly side: number } {
  const side = Math.max(1, Math.min(width, height));
  return { sx: Math.max(0, Math.round((width - side) / 2)), sy: Math.max(0, Math.round((height - side) / 2)), side };
}

/**
 * The chosen picture, as the 256 by 256 WebP that is sent (D-204): cut to its
 * middle square and scaled on a canvas, so the upload is small whatever the
 * camera made. Browsers that cannot write WebP send a PNG instead. Rejects
 * when the file is not a picture the browser can open.
 */
export async function avatarFromFile(file: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  try {
    const { sx, sy, side } = coverSquare(bitmap.width, bitmap.height);
    const canvas = document.createElement('canvas');
    canvas.width = AVATAR_SIDE;
    canvas.height = AVATAR_SIDE;
    const context = canvas.getContext('2d');
    if (context === null) throw new Error('No canvas here.');
    context.imageSmoothingQuality = 'high';
    context.drawImage(bitmap, sx, sy, side, side, 0, 0, AVATAR_SIDE, AVATAR_SIDE);
    const blob = await new Promise<Blob | null>((resolve) => { canvas.toBlob(resolve, 'image/webp', 0.86); });
    if (blob !== null && blob.type === 'image/webp') return blob;
    const png = await new Promise<Blob | null>((resolve) => { canvas.toBlob(resolve, 'image/png'); });
    if (png === null) throw new Error('The picture could not be made.');
    return png;
  } finally {
    bitmap.close();
  }
}
