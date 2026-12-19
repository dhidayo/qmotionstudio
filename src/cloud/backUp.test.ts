import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Home's Back up now (D-216): `backUpDesigns` sends designs from IndexedDB the
 * way the studio's cloud save does, with no editor store, skipping team
 * copies of others' designs. The device, the API and the account are
 * stand-ins here.
 */

const saved: string[] = [];
let answer: { ok: true; data: { version: number } } | { ok: false; status: number; code: string; message: string; body: Record<string, unknown> } = { ok: true, data: { version: 2 } };

vi.mock('@/account/account', () => ({
  getAccountState: () => ({ status: 'signed-in', account: { id: 'me' } }),
  isDevAccount: () => false,
  subscribeAccount: () => () => undefined,
}));
vi.mock('@/persist/db', () => ({
  readProject: (id: string) => Promise.resolve({ schemaVersion: 1, savedAt: 10, project: { id, name: id, scenes: [], overlays: [], audio: [] } }),
  readMedia: () => Promise.resolve(null),
  writeMedia: () => Promise.resolve(),
  writeProject: () => Promise.resolve(),
}));
vi.mock('@/document/select/media', () => ({ referencedMedia: () => new Set<string>() }));
vi.mock('./meta', () => ({
  forgetUploaded: () => Promise.resolve(), knownUploaded: () => Promise.resolve(true), markUploaded: () => Promise.resolve(),
  readHash: () => Promise.resolve(null), readSyncMark: () => Promise.resolve(null), sha256Hex: () => Promise.resolve(''),
  writeHash: () => Promise.resolve(), writeSyncMark: () => Promise.resolve(),
}));
vi.mock('./teamLinks', () => ({
  isTeamCopy: (id: string) => id === 'theirs',
  isViewOnly: () => false,
  loadTeamLinks: () => Promise.resolve(),
  setTeamLink: () => Promise.resolve(),
  teamLinkOf: () => null,
}));
vi.mock('./api', () => ({
  cloudApi: { save: (id: string) => { saved.push(id); return Promise.resolve(answer); } },
  teamDesignApi: () => ({}),
  isOffline: (f: { code: string }) => f.code === 'OFFLINE',
}));

const { backUpDesigns } = await import('./sync');

beforeEach(() => { saved.length = 0; answer = { ok: true, data: { version: 2 } }; });

describe('backUpDesigns (D-216)', () => {
  it('sends each own design and reports progress, never a team copy of someone else’s', async () => {
    const progress: string[] = [];
    const result = await backUpDesigns(['a', 'theirs', 'b'], (done, total) => { progress.push(`${String(done)}/${String(total)}`); });
    expect(saved).toEqual(['a', 'b']);
    expect(result).toMatchObject({ saved: 2, full: 0, failed: 0, stopped: null });
    expect(progress).toEqual(['0/2', '1/2', '2/2']);
  });

  it('says plainly when the account’s storage is full', async () => {
    answer = { ok: false, status: 413, code: 'STORAGE_FULL', message: '', body: {} };
    expect(await backUpDesigns(['a', 'b'])).toMatchObject({ saved: 0, full: 2 });
  });

  it('stops at the first sign of no connection', async () => {
    answer = { ok: false, status: 0, code: 'OFFLINE', message: '', body: {} };
    const result = await backUpDesigns(['a', 'b', 'c']);
    expect(saved).toEqual(['a']);
    expect(result).toMatchObject({ saved: 0, failed: 3, stopped: 'offline' });
  });
});
