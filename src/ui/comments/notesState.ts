import { create } from 'zustand';
import { COMMENT_MAX } from '@/cloud/teamDesigns';
import { newId } from '@/document/defaults';
import { readNotes, writeNotes, type PrivateNote } from '@/persist/notes';

/**
 * The open design's private notes (D-210): what the Comments panel holds on
 * a design that is not shared, kept on this device only (`persist/notes`).
 * One design at a time, the one open in the studio, read when it opens so
 * the Comments button can count them.
 */

export type NotePin = { readonly sceneIndex: number | null; readonly timeMs: number | null };

/** Said when this browser will not keep anything: the note stays until the page closes. */
export const NOT_KEPT = 'This browser is not keeping notes, so this one lasts only until you close the page. A private window can do this.';

type NotesState = {
  projectId: string | null;
  /** Null while being read. */
  notes: readonly PrivateNote[] | null;
  /** This browser would not open its storage: notes last only as long as the page. */
  unavailable: boolean;
  showResolved: boolean;
  setShowResolved: (show: boolean) => void;
  /** Reads the notes of the project now open. */
  load: (projectId: string | null) => Promise<void>;
  add: (body: string, pin: NotePin) => Promise<string | null>;
  edit: (id: string, body: string) => Promise<string | null>;
  resolve: (id: string, resolved: boolean) => Promise<string | null>;
  remove: (id: string) => Promise<string | null>;
};

function check(body: string): string | null {
  const text = body.trim();
  if (text === '') return 'Write a note first.';
  if (text.length > COMMENT_MAX) return `A note can be up to ${COMMENT_MAX.toLocaleString('en-GB')} characters.`;
  return null;
}

export const useNotes = create<NotesState>((set, get) => {
  /** Applies a change to the open project's notes and keeps them; the words of a problem, or null. */
  const change = async (next: (notes: readonly PrivateNote[]) => readonly PrivateNote[]): Promise<string | null> => {
    const { projectId, notes } = get();
    if (projectId === null || notes === null) return 'Open a design first.';
    const changed = next(notes);
    set({ notes: changed });
    if (get().unavailable) return NOT_KEPT;
    const kept = await writeNotes(projectId, changed);
    if (!kept) { set({ unavailable: true }); return NOT_KEPT; }
    return null;
  };

  return {
    projectId: null,
    notes: null,
    unavailable: false,
    showResolved: false,
    setShowResolved: (showResolved) => { set({ showResolved }); },
    load: async (projectId) => {
      if (projectId === get().projectId && get().notes !== null) return;
      set({ projectId, notes: projectId === null ? [] : null, unavailable: false });
      if (projectId === null) return;
      const found = await readNotes(projectId);
      // Another design opened while this was read: its notes are not this one's.
      if (get().projectId !== projectId) return;
      set({ notes: found ?? [], unavailable: found === null });
    },
    add: async (body, pin) => {
      const problem = check(body);
      if (problem !== null) return problem;
      const note: PrivateNote = {
        id: newId('note'),
        body: body.trim(),
        sceneIndex: pin.sceneIndex,
        timeMs: pin.timeMs,
        createdAt: Date.now(),
        editedAt: null,
        resolvedAt: null,
      };
      return change((notes) => [...notes, note]);
    },
    edit: async (id, body) => {
      const problem = check(body);
      if (problem !== null) return problem;
      const at = Date.now();
      return change((notes) => notes.map((n) => (n.id === id ? { ...n, body: body.trim(), editedAt: at } : n)));
    },
    resolve: async (id, resolved) => {
      const at = Date.now();
      return change((notes) => notes.map((n) => (n.id === id ? { ...n, resolvedAt: resolved ? at : null } : n)));
    },
    remove: async (id) => change((notes) => notes.filter((n) => n.id !== id)),
  };
});

/** Notes not resolved, for the Comments button's count. */
export function openNoteCount(notes: readonly PrivateNote[] | null): number {
  return notes === null ? 0 : notes.filter((n) => n.resolvedAt === null).length;
}
