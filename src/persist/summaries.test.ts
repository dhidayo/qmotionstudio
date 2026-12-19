import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project } from '@/document/types';

/*
 * IndexedDB, as idb-keyval sees it, in a Map: one Map per database, so the
 * summaries can be seen to sit apart from the documents. Every read of a
 * value is counted per database, to show that listing reads summaries and
 * not documents.
 */
const dbs = new Map<string, Map<IDBValidKey, unknown>>();
const reads = new Map<Map<IDBValidKey, unknown>, number>();
vi.mock('idb-keyval', () => {
  const db = (store: unknown): Map<IDBValidKey, unknown> => store as Map<IDBValidKey, unknown>;
  const read = (store: unknown, n = 1): void => { reads.set(db(store), (reads.get(db(store)) ?? 0) + n); };
  return {
    createStore: (name: string) => {
      const found = dbs.get(name) ?? new Map<IDBValidKey, unknown>();
      dbs.set(name, found);
      return found;
    },
    get: async (key: IDBValidKey, store: unknown) => { await Promise.resolve(); read(store); return db(store).get(key); },
    set: async (key: IDBValidKey, value: unknown, store: unknown) => { await Promise.resolve(); db(store).set(key, value); },
    update: async (key: IDBValidKey, updater: (old: unknown) => unknown, store: unknown) => {
      await Promise.resolve();
      db(store).set(key, updater(db(store).get(key)));
    },
    del: async (key: IDBValidKey, store: unknown) => { await Promise.resolve(); db(store).delete(key); },
    keys: async (store: unknown) => { await Promise.resolve(); return [...db(store).keys()]; },
    values: async (store: unknown) => { await Promise.resolve(); read(store, db(store).size); return [...db(store).values()]; },
  };
});

const { deleteProject, writeProject } = await import('@/persist/db');
const { listSummaries, writePicture } = await import('@/persist/summaries');

const projectsDb = (): Map<IDBValidKey, unknown> => dbs.get('motion-studio-projects') ?? new Map<IDBValidKey, unknown>();
const summariesDb = (): Map<IDBValidKey, unknown> => dbs.get('motion-studio-summaries') ?? new Map<IDBValidKey, unknown>();
const readsOf = (db: Map<IDBValidKey, unknown>): number => reads.get(db) ?? 0;

function project(id: string, change: Partial<Project> = {}): Project {
  return {
    schemaVersion: 1, id, name: `Design ${id}`, mode: 'showcase', aspect: '1:1',
    scenes: [{ id: `${id}-s1` }] as unknown as Project['scenes'], overlays: [], audio: [],
    brand: {} as Project['brand'], createdAt: 1_000, updatedAt: 1_000, ...change,
  };
}

const picture = { type: 'image/webp', bytes: new Uint8Array([1, 2, 3]).buffer, at: 5 };

let clock = 10_000;
beforeEach(() => {
  for (const db of dbs.values()) db.clear();
  reads.clear();
  clock = 10_000;
  vi.spyOn(Date, 'now').mockImplementation(() => { clock += 1; return clock; });
});

describe('design summaries (D-214)', () => {
  it('writes a summary with every save, and deletes it with the design', async () => {
    await writeProject({ schemaVersion: 1, project: project('a', { mode: 'motionAd', aspect: '9:16', name: 'Launch' }) });
    const [summary] = await listSummaries();
    expect(summary).toEqual({ id: 'a', name: 'Launch', mode: 'motionAd', aspect: '9:16', scenes: 1, createdAt: 1_000, savedAt: 10_001 });
    // Kept in a database of its own.
    expect(summariesDb().has('a')).toBe(true);
    await deleteProject('a');
    expect(summariesDb().has('a')).toBe(false);
    expect(await listSummaries()).toEqual([]);
  });

  it('lists newest saved first', async () => {
    await writeProject({ schemaVersion: 1, project: project('a') });
    await writeProject({ schemaVersion: 1, project: project('b') });
    await writeProject({ schemaVersion: 1, project: project('c') });
    await writeProject({ schemaVersion: 1, project: project('a', { name: 'Again' }) });
    expect((await listSummaries()).map((s) => s.id)).toEqual(['a', 'c', 'b']);
  });

  it('keeps the picture when only the fields change, and drops it with the design', async () => {
    await writeProject({ schemaVersion: 1, project: project('a') });
    expect(await writePicture('a', picture)).toBe(true);
    await writeProject({ schemaVersion: 1, project: project('a', { name: 'Renamed' }) });
    const [summary] = await listSummaries();
    expect(summary?.name).toBe('Renamed');
    expect(summary?.picture).toEqual(picture);
    await deleteProject('a');
    // A picture finished after its design was deleted is not kept.
    expect(await writePicture('a', picture)).toBe(false);
    expect(await listSummaries()).toEqual([]);
  });

  it('builds the summaries of designs saved before they existed once, then reads summaries only', async () => {
    // 200 designs written the old way: the documents alone.
    for (let i = 0; i < 200; i += 1) {
      projectsDb().set(`old-${String(i)}`, { schemaVersion: 1, project: project(`old-${String(i)}`, { scenes: [] }), savedAt: 1_000 + i });
    }
    const first = await listSummaries();
    expect(first).toHaveLength(200);
    expect(first[0]).toEqual({ id: 'old-199', name: 'Design old-199', mode: 'showcase', aspect: '1:1', scenes: 0, createdAt: 1_000, savedAt: 1_199 });
    expect(first[0]?.picture).toBeUndefined();
    expect(readsOf(projectsDb())).toBe(200);
    expect(summariesDb().size).toBe(200);
    reads.clear();
    const again = await listSummaries();
    expect(again).toEqual(first);
    // Not one document read the second time.
    expect(readsOf(projectsDb())).toBe(0);
    expect(readsOf(summariesDb())).toBe(200);
  });

  it('forgets a summary whose design is gone', async () => {
    await writeProject({ schemaVersion: 1, project: project('a') });
    projectsDb().delete('a');
    expect(await listSummaries()).toEqual([]);
    expect(summariesDb().has('a')).toBe(false);
  });
});
