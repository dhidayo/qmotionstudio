import { beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * IndexedDB, as idb-keyval sees it, in a Map: one Map per database, so the
 * notes can be seen to sit apart from the projects. `broken` makes every
 * call fail, as a browser that will not open its storage does.
 */
const dbs = new Map<string, Map<IDBValidKey, unknown>>();
let broken = false;
vi.mock('idb-keyval', () => {
  const fail = (): void => { if (broken) throw new Error('IndexedDB is not available.'); };
  const db = (store: unknown): Map<IDBValidKey, unknown> => store as Map<IDBValidKey, unknown>;
  return {
    createStore: (name: string) => {
      fail();
      const found = dbs.get(name) ?? new Map<IDBValidKey, unknown>();
      dbs.set(name, found);
      return found;
    },
    get: async (key: IDBValidKey, store: unknown) => { await Promise.resolve(); fail(); return db(store).get(key); },
    set: async (key: IDBValidKey, value: unknown, store: unknown) => { await Promise.resolve(); fail(); db(store).set(key, value); },
    del: async (key: IDBValidKey, store: unknown) => { await Promise.resolve(); fail(); db(store).delete(key); },
    keys: async (store: unknown) => { await Promise.resolve(); fail(); return [...db(store).keys()]; },
  };
});

const { readNotes, writeNotes, deleteNotes } = await import('@/persist/notes');
const { deleteProject } = await import('@/persist/db');
const { NOT_KEPT, openNoteCount, useNotes } = await import('./notesState');

const pin = { sceneIndex: 1, timeMs: 4000 };
const notesDb = (): Map<IDBValidKey, unknown> | undefined => dbs.get('motion-studio-notes');

beforeEach(() => {
  broken = false;
  for (const db of dbs.values()) db.clear();
  useNotes.setState({ projectId: null, notes: null, unavailable: false, showResolved: false });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('private notes on this device (D-210)', () => {
  it('starts with none, and adds a note pinned to the moment on screen', async () => {
    await useNotes.getState().load('proj_a');
    expect(useNotes.getState().notes).toEqual([]);
    expect(await useNotes.getState().add('  Check the logo timing  ', pin)).toBeNull();
    const [note] = useNotes.getState().notes ?? [];
    expect(note).toMatchObject({ body: 'Check the logo timing', sceneIndex: 1, timeMs: 4000, editedAt: null, resolvedAt: null });
    expect(note?.id.startsWith('note_')).toBe(true);
    // Kept in a database of its own, keyed by the project, and read back after a reload.
    expect(await readNotes('proj_a')).toEqual([note]);
    expect(openNoteCount(useNotes.getState().notes)).toBe(1);
  });

  it('refuses an empty note or one too long', async () => {
    await useNotes.getState().load('proj_a');
    expect(await useNotes.getState().add('   ', pin)).toBe('Write a note first.');
    expect(await useNotes.getState().add('x'.repeat(2001), pin)).toMatch(/up to 2,000 characters/);
    expect(useNotes.getState().notes).toEqual([]);
  });

  it('edits, resolves, reopens and deletes a note, keeping each change', async () => {
    await useNotes.getState().load('proj_a');
    await useNotes.getState().add('First', pin);
    const id = useNotes.getState().notes?.[0]?.id ?? '';
    expect(await useNotes.getState().edit(id, 'First, changed')).toBeNull();
    expect((await readNotes('proj_a'))?.[0]).toMatchObject({ body: 'First, changed' });
    expect((await readNotes('proj_a'))?.[0]?.editedAt).not.toBeNull();

    await useNotes.getState().resolve(id, true);
    expect((await readNotes('proj_a'))?.[0]?.resolvedAt).not.toBeNull();
    expect(openNoteCount(useNotes.getState().notes)).toBe(0);
    await useNotes.getState().resolve(id, false);
    expect((await readNotes('proj_a'))?.[0]?.resolvedAt).toBeNull();

    await useNotes.getState().remove(id);
    expect(useNotes.getState().notes).toEqual([]);
    // No notes left: nothing kept for the project at all.
    expect(notesDb()?.has('proj_a')).toBe(false);
  });

  it('keeps each design’s notes apart', async () => {
    await useNotes.getState().load('proj_a');
    await useNotes.getState().add('On A', pin);
    await useNotes.getState().load('proj_b');
    expect(useNotes.getState().notes).toEqual([]);
    await useNotes.getState().load('proj_a');
    expect(useNotes.getState().notes?.map((n) => n.body)).toEqual(['On A']);
  });

  it('never puts a note in the project itself', async () => {
    await useNotes.getState().load('proj_a');
    await useNotes.getState().add('Private', pin);
    expect(JSON.stringify([...(dbs.get('motion-studio-projects')?.values() ?? [])])).not.toContain('Private');
  });

  it('deletes a project’s notes when the project is deleted', async () => {
    await writeNotes('proj_a', [{ id: 'note_1', body: 'A', sceneIndex: null, timeMs: null, createdAt: 1, editedAt: null, resolvedAt: null }]);
    await writeNotes('proj_b', [{ id: 'note_2', body: 'B', sceneIndex: null, timeMs: null, createdAt: 1, editedAt: null, resolvedAt: null }]);
    await deleteProject('proj_a');
    expect(await readNotes('proj_a')).toEqual([]);
    expect((await readNotes('proj_b'))?.map((n) => n.body)).toEqual(['B']);
  });

  it('ignores anything stored that is not a note', async () => {
    await writeNotes('proj_a', [{ id: 'note_1', body: 'A', sceneIndex: null, timeMs: null, createdAt: 1, editedAt: null, resolvedAt: null }]);
    notesDb()?.set('proj_a', [...((notesDb()?.get('proj_a') as unknown[] | undefined) ?? []), { nonsense: true }]);
    notesDb()?.set('proj_b', 'not a list');
    expect((await readNotes('proj_a'))?.length).toBe(1);
    expect(await readNotes('proj_b')).toEqual([]);
  });

  it('works for the page, and says so, when the browser keeps nothing', async () => {
    broken = true;
    expect(await readNotes('proj_a')).toBeNull();
    expect(await writeNotes('proj_a', [])).toBe(false);
    await expect(deleteNotes('proj_a')).resolves.toBeUndefined();

    await useNotes.getState().load('proj_a');
    expect(useNotes.getState().notes).toEqual([]);
    expect(useNotes.getState().unavailable).toBe(true);
    expect(await useNotes.getState().add('Only for now', pin)).toBe(NOT_KEPT);
    expect(useNotes.getState().notes?.map((n) => n.body)).toEqual(['Only for now']);
  });

  it('says so when keeping fails after the notes were read', async () => {
    await useNotes.getState().load('proj_a');
    broken = true;
    expect(await useNotes.getState().add('Lost on close', pin)).toBe(NOT_KEPT);
    expect(useNotes.getState().unavailable).toBe(true);
    expect(useNotes.getState().notes?.length).toBe(1);
  });

  it('never reaches the network: an Only me note is not sent anywhere', async () => {
    const fetch = vi.fn(() => Promise.reject(new Error('No network in this test.')));
    vi.stubGlobal('fetch', fetch);
    try {
      await useNotes.getState().load('proj_a');
      await useNotes.getState().add('Only for me', pin);
      const id = useNotes.getState().notes?.[0]?.id ?? '';
      await useNotes.getState().edit(id, 'Still only for me');
      await useNotes.getState().resolve(id, true);
      await useNotes.getState().remove(id);
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
