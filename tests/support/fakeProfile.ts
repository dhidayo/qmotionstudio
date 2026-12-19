import type { Page, Route } from '@playwright/test';

/**
 * A stand-in for the profile's calls (D-204), `/api/account/*`, for the specs
 * that run against Vite alone. It remembers the name and the picture for the
 * page's life and serves the picture back, as the Worker does
 * (server/account/routes.ts, tested in server/account.test.ts).
 */

/** A 2 by 2 PNG in a calm blue: the "uploaded" picture. */
export const FAKE_PICTURE_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGOwjWoAIgYIBQAdhgRdzd9+FwAAAABJRU5ErkJggg==',
  'base64',
);

export type FakeProfile = { readonly name: () => string; readonly image: () => string | null; readonly uploads: () => number };

function json(route: Route, status: number, body: unknown): Promise<void> {
  return route.fulfill({ status, contentType: 'application/json', headers: { 'Cache-Control': 'no-store' }, body: JSON.stringify(body) });
}

export async function fakeProfile(page: Page, userId: string, start: { name?: string; image?: string | null } = {}): Promise<FakeProfile> {
  let name = start.name ?? '';
  let image = start.image ?? null;
  let uploads = 0;
  await page.route('**/api/account/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === '/api/account/profile' && request.method() === 'PATCH') {
      const body = request.postDataJSON() as { name?: string };
      const next = (body.name ?? '').trim();
      if (next === '') return json(route, 400, { code: 'INVALID_NAME', message: 'Type your name.' });
      name = next;
      return json(route, 200, { ok: true, name });
    }
    if (path === '/api/account/profile' && request.method() === 'GET') {
      // Where the picture came from (D-212): only ever an upload in these specs.
      return json(route, 200, { ok: true, picture: image === null ? null : 'upload' });
    }
    if (path === '/api/account/avatar' && request.method() === 'PUT') {
      uploads += 1;
      image = `/api/account/avatar/${userId}/${String(uploads).padStart(32, '0')}.png`;
      return json(route, 200, { ok: true, image });
    }
    if (path === '/api/account/avatar' && request.method() === 'DELETE') {
      image = null;
      return json(route, 200, { ok: true, image: null });
    }
    if (path.startsWith('/api/account/avatar/') && request.method() === 'GET') {
      return route.fulfill({ status: 200, contentType: 'image/png', headers: { 'X-Content-Type-Options': 'nosniff' }, body: FAKE_PICTURE_PNG });
    }
    return json(route, 404, { code: 'NOT_FOUND' });
  });
  return { name: () => name, image: () => image, uploads: () => uploads };
}
