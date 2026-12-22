import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * A design's picture going to the account (D-221): with a save, only when it
 * changed since the last one sent from this device; at once when the studio
 * draws one for a design already in the account; never for a team design
 * someone else shared. The device, the API and the account are stand-ins.
 */

const sent: { id: string; type: string }[] = [];
const pictureMarks = new Map<string, number>();
const syncMarks = new Set<string>();
let picture: { type: string; bytes: ArrayBuffer; at: number } | null = { type: 'image/webp', bytes: new ArrayBuffer(8), at: 100 };
let pictureAnswer: { ok: true; data: { picture: string; changed: boolean } } | { ok: false; status: number; code: string; message: string; body: Record<string, unknown> } = { ok: true, data: { picture: 'h', changed: true } };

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
vi.mock('@/persist/summaries', () => ({ readPicture: () => Promise.resolve(picture) }));
vi.mock('@/document/select/media', () => ({ referencedMedia: () => new Set<string>() }));
vi.mock('./meta', () => ({
  forgetUploaded: () => Promise.resolve(), knownUploaded: () => Promise.resolve(true), markUploaded: () => Promise.resolve(),
  readHash: () => Promise.resolve(null), sha256Hex: () => Promise.resolve(''), writeHash: () => Promise.resolve(),
  readSyncMark: (_: string, id: string) => Promise.resolve(syncMarks.has(id) ? { version: 1, at: 1 } : null),
  writeSyncMark: (_: string, id: string) => { syncMarks.add(id); return Promise.resolve(); },
  readPictureMark: (_: string, id: string) => Promise.resolve(pictureMarks.get(id) ?? null),
  writePictureMark: (_: string, id: string, at: number) => { pictureMarks.set(id, at); return Promise.resolve(); },
}));
vi.mock('./teamLinks', () => ({
  isTeamCopy: (id: string) => id === 'theirs',
  isViewOnly: () => false,
  loadTeamLinks: () => Promise.resolve(),
  setTeamLink: () => Promise.resolve(),
  teamLinkOf: (id: string) => (id === 'theirs' ? { ownerId: 'them', ownerName: 'Them', role: 'editor', active: true, endsAt: null } : null),
}));
vi.mock('./api', () => {
  const api = {
    save: () => Promise.resolve({ ok: true, data: { version: 2 } }),
    sendPicture: (id: string, blob: Blob) => { sent.push({ id, type: blob.type }); return Promise.resolve(pictureAnswer); },
  };
  return { cloudApi: api, teamDesignApi: () => api, isOffline: (f: { code: string }) => f.code === 'OFFLINE' };
});

const { cloudAfterPicture, sendProject } = await import('./sync');

beforeEach(() => {
  sent.length = 0;
  pictureMarks.clear();
  syncMarks.clear();
  picture = { type: 'image/webp', bytes: new ArrayBuffer(8), at: 100 };
  pictureAnswer = { ok: true, data: { picture: 'h', changed: true } };
});

describe('design pictures to the account (D-221)', () => {
  it('sends the picture with a save, and not again until it changes', async () => {
    expect(await sendProject('a')).toBe('saved');
    expect(sent).toEqual([{ id: 'a', type: 'image/webp' }]);
    await sendProject('a');
    expect(sent).toHaveLength(1);
    picture = { type: 'image/jpeg', bytes: new ArrayBuffer(8), at: 200 };
    await sendProject('a');
    expect(sent).toEqual([{ id: 'a', type: 'image/webp' }, { id: 'a', type: 'image/jpeg' }]);
  });

  it('tries again with the next save when a picture could not go', async () => {
    pictureAnswer = { ok: false, status: 0, code: 'OFFLINE', message: '', body: {} };
    await sendProject('a');
    pictureAnswer = { ok: true, data: { picture: 'h', changed: true } };
    await sendProject('a');
    expect(sent).toHaveLength(2);
    await sendProject('a');
    expect(sent).toHaveLength(2);
  });

  it('sends nothing for a design with no picture yet, or a team design someone else shared', async () => {
    picture = null;
    await sendProject('a');
    picture = { type: 'image/webp', bytes: new ArrayBuffer(8), at: 100 };
    await sendProject('theirs');
    await cloudAfterPicture('theirs');
    expect(sent).toEqual([]);
  });

  it('sends a newly drawn picture at once for a design already in the account, and waits for the first save otherwise', async () => {
    await cloudAfterPicture('new');
    expect(sent).toEqual([]);
    syncMarks.add('old');
    await cloudAfterPicture('old');
    expect(sent).toEqual([{ id: 'old', type: 'image/webp' }]);
  });
});
