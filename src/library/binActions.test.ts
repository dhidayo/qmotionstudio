import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project } from '@/document/types';

/*
 * The Bin on this device and its account (D-220). IndexedDB is a Map per
 * database, as idb-keyval sees it; the account is a stand-in server behind
 * `fetch`; who is signed in is a variable.
 */
const dbs = new Map<string, Map<IDBValidKey, unknown>>();
vi.mock('idb-keyval', () => {
  const db = (store: unknown): Map<IDBValidKey, unknown> => store as Map<IDBValidKey, unknown>;
  return {
    createStore: (name: string) => {
      const found = dbs.get(name) ?? new Map<IDBValidKey, unknown>();
      dbs.set(name, found);
      return found;
    },
    get: async (key: IDBValidKey, store: unknown) => { await Promise.resolve(); return db(store).get(key); },
    set: async (key: IDBValidKey, value: unknown, store: unknown) => { await Promise.resolve(); db(store).set(key, value); },
    update: async (key: IDBValidKey, updater: (old: unknown) => unknown, store: unknown) => { await Promise.resolve(); db(store).set(key, updater(db(store).get(key))); },
    del: async (key: IDBValidKey, store: unknown) => { await Promise.resolve(); db(store).delete(key); },
    keys: async (store: unknown) => { await Promise.resolve(); return [...db(store).keys()]; },
    values: async (store: unknown) => { await Promise.resolve(); return [...db(store).values()]; },
  };
});

let signedIn: string | null = null;
vi.mock('@/account/account', () => ({
  getAccountState: () => (signedIn === null ? { status: 'signed-out' } : { status: 'signed-in', account: { id: signedIn } }),
  isDevAccount: () => false,
  subscribeAccount: () => () => undefined,
}));

let kitLogo: string | null = null;
vi.mock('@/brand/kitStore', () => ({ readKits: () => ({ kits: kitLogo === null ? [] : [{ id: 'k1', logo: { mediaId: kitLogo } }], active: null, forNew: false }) }));

/** When the stand-in account says a design was binned: an hour ago. */
const BINNED_AT = Date.now() - 3_600_000;

/** The account: its designs, its Bin, and whether it can be reached. */
const server = {
  online: true,
  active: new Map<string, number>(),
  binned: new Map<string, { name: string; binnedAt: number; wasShared: boolean }>(),
  calls: [] as string[],
};

function answer(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

vi.stubGlobal('navigator', { get onLine() { return server.online; } });
vi.stubGlobal('fetch', (url: string, init: { method?: string } = {}) => {
  const method = init.method ?? 'GET';
  const path = url.replace('/api/cloud', '');
  server.calls.push(`${method} ${path}`);
  if (method === 'GET' && path === '/projects') {
    return Promise.resolve(answer(200, { projects: [...server.active].map(([id, currentVersion]) => ({ id, name: id, updatedAt: 1, size: 1, currentVersion })) }));
  }
  if (method === 'GET' && path === '/bin') {
    return Promise.resolve(answer(200, { designs: [...server.binned].map(([id, d]) => ({ id, name: d.name, binnedAt: d.binnedAt, purgeAt: d.binnedAt + 30 * 86_400_000, updatedAt: 1, size: 1, wasShared: d.wasShared })) }));
  }
  const bin = /^\/projects\/([^/]+)\/bin(\/restore)?$/.exec(path);
  if (method === 'POST' && bin !== null) {
    const id = bin[1] ?? '';
    if (bin[2] === undefined) {
      if (!server.active.has(id)) return Promise.resolve(answer(404, { code: 'NOT_FOUND' }));
      server.active.delete(id);
      server.binned.set(id, { name: id, binnedAt: BINNED_AT, wasShared: true });
      return Promise.resolve(answer(200, { ok: true, binnedAt: BINNED_AT, unshared: true }));
    }
    const was = server.binned.get(id);
    if (was === undefined) return Promise.resolve(answer(404, { code: 'NOT_FOUND' }));
    server.binned.delete(id);
    server.active.set(id, 1);
    return Promise.resolve(answer(200, { ok: true, wasShared: was.wasShared }));
  }
  const one = /^\/projects\/([^/]+)$/.exec(path);
  if (method === 'DELETE' && one !== null) {
    const id = one[1] ?? '';
    const had = server.active.delete(id) || server.binned.delete(id);
    return Promise.resolve(had ? answer(200, { ok: true }) : answer(404, { code: 'NOT_FOUND' }));
  }
  if (method === 'POST' && path === '/bin/empty') {
    const deleted = server.binned.size;
    server.binned.clear();
    return Promise.resolve(answer(200, { ok: true, deleted, freedBytes: 0 }));
  }
  return Promise.resolve(answer(404, { code: 'NOT_FOUND' }));
});

const { writeProject, writeMedia, readProject, readMedia, listProjects } = await import('@/persist/db');
const { listSummaries } = await import('@/persist/summaries');
const { writeSyncMark, readSyncMark } = await import('@/cloud/meta');
const bin = await import('./binActions');

const DAY = 86_400_000;

function project(id: string, media: string[] = []): Project {
  return {
    id, name: `Design ${id}`, mode: 'showcase', aspect: '1:1', createdAt: 1,
    scenes: media.map((mediaId, i) => ({ id: `s${String(i)}`, inputs: { photos: [{ mediaId }] } })),
  } as unknown as Project;
}

async function design(id: string, media: string[] = []): Promise<void> {
  await writeProject({ schemaVersion: 1, project: project(id, media) });
}

async function file(id: string, size = 100): Promise<void> {
  await writeMedia({ id, kind: 'image', name: `${id}.png`, blob: new Blob([new Uint8Array(size)], { type: 'image/png' }) });
}

const listed = async (): Promise<string[]> => (await listProjects()).map((p) => p.project.id).sort();

beforeEach(() => {
  for (const db of dbs.values()) db.clear();
  signedIn = null;
  kitLogo = null;
  server.online = true;
  server.active.clear();
  server.binned.clear();
  server.calls.length = 0;
});

describe('the Bin on this device, signed out (D-220)', () => {
  it('hides a binned design from every list, keeps it, and restores it as it was', async () => {
    await file('upload:a');
    await design('a', ['upload:a']);
    await design('b');
    expect(await bin.moveToBin({ id: 'a', name: 'Design a', extra: 'ignored' })).toEqual({ ok: true });
    expect(await listed()).toEqual(['b']);
    expect((await listSummaries()).map((s) => s.id)).toEqual(['b']);
    expect((await listSummaries({ includeBinned: true })).map((s) => s.id).sort()).toEqual(['a', 'b']);
    expect(await readProject('a')).not.toBeNull();
    expect(server.calls).toEqual([]);

    const inBin = await bin.listBin();
    expect(inBin).toEqual([expect.objectContaining({ id: 'a', name: 'Design a', daysLeft: 30, onDevice: true, inAccount: false, mode: 'showcase' })]);

    expect(await bin.restoreFromBin('a')).toEqual({ ok: true });
    expect(await listed()).toEqual(['a', 'b']);
    expect(await bin.listBin()).toEqual([]);
    expect(await readMedia('upload:a')).not.toBeNull();
  });

  it('deletes forever with the files only that design used, and keeps 30 days at most', async () => {
    await file('upload:own');
    await file('upload:both');
    await design('a', ['upload:own', 'upload:both']);
    await design('b', ['upload:both']);
    await bin.moveToBin({ id: 'a', name: 'Design a' });
    expect(await bin.deleteForever('a')).toEqual({ ok: true });
    expect(await readProject('a')).toBeNull();
    expect(await readMedia('upload:own')).toBeNull();
    expect(await readMedia('upload:both')).not.toBeNull();
    expect(await bin.listBin()).toEqual([]);

    await bin.moveToBin({ id: 'b', name: 'Design b' });
    await bin.syncBin(Date.now() + 29 * DAY);
    expect(await readProject('b')).not.toBeNull();
    await bin.syncBin(Date.now() + 31 * DAY);
    expect(await readProject('b')).toBeNull();
    expect(await bin.listBin()).toEqual([]);
  });

  it('empties the Bin', async () => {
    await design('a');
    await design('b');
    await design('c');
    await bin.moveToBin({ id: 'a', name: 'a' });
    await bin.moveToBin({ id: 'b', name: 'b' });
    expect(await bin.emptyBin()).toMatchObject({ ok: true, deleted: 2 });
    expect(await listed()).toEqual(['c']);
    expect(await readProject('a')).toBeNull();
  });
});

describe('the Bin with an account (D-220)', () => {
  it('bins the account’s copy too, and says when sharing stopped', async () => {
    signedIn = 'me';
    await design('a');
    server.active.set('a', 2);
    expect(await bin.moveToBin({ id: 'a', name: 'Design a' })).toEqual({ ok: true, unshared: true });
    expect(server.binned.has('a')).toBe(true);
    const inBin = await bin.listBin();
    expect(inBin).toEqual([expect.objectContaining({ id: 'a', onDevice: true, inAccount: true, wasShared: true, binnedAt: BINNED_AT })]);
    expect(await bin.restoreFromBin('a')).toEqual({ ok: true, wasShared: true });
    expect(server.active.has('a')).toBe(true);
    expect(await listed()).toEqual(['a']);
  });

  it('keeps a change made offline and sends it once the account can be reached', async () => {
    signedIn = 'me';
    await design('a');
    server.active.set('a', 1);
    server.online = false;
    expect(await bin.moveToBin({ id: 'a', name: 'Design a' })).toEqual({ ok: true, waiting: true });
    expect(await listed()).toEqual([]);
    expect(server.binned.has('a')).toBe(false);
    server.online = true;
    await bin.syncBin();
    expect(server.binned.has('a')).toBe(true);
  });

  it('follows other devices: binned there is binned here, restored or deleted there is too', async () => {
    signedIn = 'me';
    await design('a');
    await design('b');
    await design('c');
    for (const id of ['a', 'b', 'c']) await writeSyncMark('me', id, { version: 1, at: Date.now() + DAY });
    server.binned.set('a', { name: 'Design a', binnedAt: BINNED_AT, wasShared: false });
    server.active.set('b', 1);
    await bin.syncBin();
    expect(await listed()).toEqual(['b', 'c']);

    // Restored elsewhere.
    server.binned.delete('a');
    server.active.set('a', 1);
    await bin.syncBin();
    expect(await listed()).toEqual(['a', 'b', 'c']);

    // Binned here, then deleted for good elsewhere: it goes here too.
    await bin.moveToBin({ id: 'b', name: 'Design b' });
    server.binned.delete('b');
    await bin.syncBin();
    expect(await readProject('b')).toBeNull();
    // Never sent to the account: left alone, whatever the account says.
    await design('local');
    await bin.moveToBin({ id: 'local', name: 'local' });
    await bin.syncBin();
    expect(await readProject('local')).not.toBeNull();
  });
});

describe('removing from this device (D-220)', () => {
  it('is offered only for designs safely in the account, and keeps them there', async () => {
    signedIn = 'me';
    await file('upload:x');
    await design('safe', ['upload:x']);
    await design('changed');
    await design('never');
    const savedAt = (await readProject('safe'))?.savedAt ?? 0;
    await writeSyncMark('me', 'safe', { version: 3, at: savedAt });
    await writeSyncMark('me', 'changed', { version: 3, at: 0 });
    server.active.set('safe', 3);
    server.active.set('changed', 3);
    const accountList = [...server.active].map(([id, currentVersion]) => ({ id, name: id, updatedAt: 1, size: 1, currentVersion }));
    expect([...await bin.removableFromDevice(['safe', 'changed', 'never'], accountList)]).toEqual(['safe']);

    expect(await bin.removeFromDevice('changed')).toMatchObject({ ok: false });
    expect(await readProject('changed')).not.toBeNull();
    expect(await bin.removeFromDevice('safe')).toEqual({ ok: true });
    expect(await readProject('safe')).toBeNull();
    expect(await readMedia('upload:x')).toBeNull();
    expect(await readSyncMark('me', 'safe')).toBeNull();
    expect(server.active.has('safe')).toBe(true);

    signedIn = null;
    expect(await bin.removeFromDevice('never')).toMatchObject({ ok: false });
  });
});

describe('clearing unused photos and videos (F23, D-220)', () => {
  it('clears only files no design, binned design, brand kit or open design uses, and never fresh ones', async () => {
    const old = (n: number): string => `upload:${(1_000 + n).toString(36)}:0`;
    const fresh = `upload:${Date.now().toString(36)}:0`;
    await file(old(1), 300);
    await file(old(2), 400);
    await file(old(3));
    await file(old(4));
    await file(old(5));
    await file(fresh, 50);
    await design('kept', [old(3)]);
    await design('binned', [old(4)]);
    await bin.moveToBin({ id: 'binned', name: 'binned' });
    kitLogo = old(5);

    expect(await bin.findUnusedMedia()).toEqual({ count: 2, bytes: 700 });
    expect(await bin.findUnusedMedia([old(1)])).toEqual({ count: 1, bytes: 400 });
    expect(await bin.clearUnusedMedia()).toEqual({ count: 2, bytes: 700 });
    expect(await readMedia(old(1))).toBeNull();
    expect(await readMedia(old(2))).toBeNull();
    for (const id of [old(3), old(4), old(5), fresh]) expect(await readMedia(id), id).not.toBeNull();
    expect(await bin.findUnusedMedia()).toEqual({ count: 0, bytes: 0 });
  });
});
