import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { socialStatus } from './api';
import { socialShareTargets } from './shareTargets';

/*
 * The share sheet's "Post to …" targets (D-226): none while the server says
 * posting is off, and only for connected accounts whose platform takes the
 * file. The server is a stand-in; nothing leaves the machine.
 */

type Answer = (path: string) => Response;
let answer: Answer = () => new Response('{"code":"NOT_FOUND"}', { status: 404 });

beforeEach(() => {
  vi.stubGlobal('navigator', { onLine: true });
  vi.stubGlobal('fetch', (path: string) => Promise.resolve(answer(path)));
});
afterEach(() => { vi.unstubAllGlobals(); });

const json = (body: unknown): Response => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

describe('Post to a platform, from the share sheet (D-226)', () => {
  it('offers nothing while posting is switched off', async () => {
    expect(await socialStatus()).toBeNull();
    expect(await socialShareTargets()).toEqual([]);
  });

  it('offers each connected account, for the files its platform takes', async () => {
    answer = (path) => path.endsWith('/status')
      ? json({ on: true, platforms: ['instagram', 'youtube'] })
      : json({ accounts: [
        { id: 'a1', platform: 'instagram', name: '@studio', connectedAt: 1 },
        { id: 'a2', platform: 'youtube', name: 'Studio channel', connectedAt: 2 },
        // A platform switched off since it was connected is not offered.
        { id: 'a3', platform: 'x', name: '@studio', connectedAt: 3 },
      ] });
    const targets = await socialShareTargets();
    expect(targets.map((t) => t.label)).toEqual(['Post to Instagram (@studio)', 'Post to YouTube (Studio channel)']);
    const [instagram, youtube] = targets;
    const video = new Blob(['v'], { type: 'video/mp4' });
    expect(instagram?.accepts(new Blob(['p'], { type: 'image/jpeg' }))).toBe(true);
    expect(instagram?.accepts(new Blob(['p'], { type: 'image/png' }))).toBe(false);
    expect(instagram?.accepts(video)).toBe(true);
    expect(youtube?.accepts(new Blob(['p'], { type: 'image/jpeg' }))).toBe(false);
    expect(youtube?.accepts(video)).toBe(true);
  });
});
