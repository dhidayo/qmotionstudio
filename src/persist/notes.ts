import { createStore, del, get, set, type UseStore } from 'idb-keyval';

/**
 * Private notes on a design (D-210): on this device only.
 *
 * A database of their own (D-068), keyed by project id, and never inside the
 * project document: the document is what is saved to the account and what
 * the team opens once a design is shared, and sharing must not reveal a
 * note. Nothing here is ever uploaded.
 *
 * Every call is wrapped: a browser that will not open IndexedDB (some
 * private windows) gets no notes kept, never an error in the studio.
 */

export type PrivateNote = {
  readonly id: string;
  readonly body: string;
  /** Where it is pinned: the scene and the moment on screen when it was written, as a comment is. */
  readonly sceneIndex: number | null;
  readonly timeMs: number | null;
  readonly createdAt: number;
  readonly editedAt: number | null;
  readonly resolvedAt: number | null;
};

let store: UseStore | null = null;

/** Opened on first use, so a page that never asks for notes never opens the database. */
function notesStore(): UseStore {
  store ??= createStore('motion-studio-notes', 'notes');
  return store;
}

const isNote = (value: unknown): value is PrivateNote => {
  if (typeof value !== 'object' || value === null) return false;
  const note = value as Record<string, unknown>;
  return typeof note['id'] === 'string' && typeof note['body'] === 'string' && typeof note['createdAt'] === 'number';
};

/** The project's notes, oldest first; null when this browser keeps nothing. */
export async function readNotes(projectId: string): Promise<readonly PrivateNote[] | null> {
  try {
    const found = await get<unknown>(projectId, notesStore());
    return Array.isArray(found) ? found.filter(isNote) : [];
  } catch (error) {
    console.error('Could not read the private notes.', error);
    return null;
  }
}

/** Keeps the project's notes, or forgets them when there are none. True once kept. */
export async function writeNotes(projectId: string, notes: readonly PrivateNote[]): Promise<boolean> {
  try {
    if (notes.length === 0) await del(projectId, notesStore());
    else await set(projectId, notes, notesStore());
    return true;
  } catch (error) {
    console.error('Could not keep the private notes.', error);
    return false;
  }
}

/** With the project (`deleteProject`): its notes go too. */
export async function deleteNotes(projectId: string): Promise<void> {
  try {
    await del(projectId, notesStore());
  } catch (error) {
    console.error('Could not delete the private notes.', error);
  }
}
