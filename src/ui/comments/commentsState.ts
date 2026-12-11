import { create } from 'zustand';
import { isOffline } from '@/cloud/api';
import { teamApi, type NewComment } from '@/cloud/teamApi';
import type { CommentsAnswer } from '@/cloud/teamDesigns';

/**
 * The open design's comments (D-202): whether the panel is open, what the
 * server last said, and the calls that change them. One design at a time,
 * the one open in the studio; asked for when it opens, and every 25 seconds
 * while the panel is open and the tab is visible (CommentsHost).
 */

export type CommentsTarget = { readonly ownerId: string; readonly projectId: string };

type CommentsState = {
  open: boolean;
  /** A comment to bring into view when it arrives (a mention's link). */
  focusId: string | null;
  showResolved: boolean;
  target: CommentsTarget | null;
  data: CommentsAnswer | null;
  problem: string | null;
  setOpen: (open: boolean, focusId?: string | null) => void;
  setShowResolved: (show: boolean) => void;
  setTarget: (target: CommentsTarget | null) => void;
  /** Asks the server again; quiet when nothing changed. */
  load: () => Promise<void>;
  add: (comment: NewComment) => Promise<string | null>;
  edit: (id: string, body: string) => Promise<string | null>;
  remove: (id: string) => Promise<string | null>;
  resolve: (id: string, resolved: boolean) => Promise<string | null>;
  markRead: (ids: readonly string[]) => Promise<void>;
};

const sameTarget = (a: CommentsTarget | null, b: CommentsTarget | null): boolean =>
  a?.ownerId === b?.ownerId && a?.projectId === b?.projectId;

/** A failed call's words, for the panel to say. */
function why(result: { readonly code: string; readonly message: string; readonly status: number }): string {
  if (result.code === 'OFFLINE' || result.code === 'UNREACHABLE') return 'You’re offline. Comments need a connection.';
  if (result.code === 'TOO_MANY_REQUESTS') return 'That is a lot of comments in a short time. Wait a few minutes, then try again.';
  return result.message !== '' ? result.message : 'That did not work. Try again.';
}

export const useComments = create<CommentsState>((set, get) => {
  /** Runs a change, then reads the comments again; the error's words, or null. */
  const change = async (run: (target: CommentsTarget) => Promise<{ ok: true } | { ok: false; code: string; message: string; status: number }>): Promise<string | null> => {
    const target = get().target;
    if (target === null) return 'Open a team design first.';
    const result = await run(target);
    if (!result.ok) return why(result);
    await get().load();
    return null;
  };

  return {
    open: false,
    focusId: null,
    showResolved: false,
    target: null,
    data: null,
    problem: null,
    setOpen: (open, focusId = null) => { set({ open, focusId: open ? focusId : null }); },
    setShowResolved: (showResolved) => { set({ showResolved }); },
    setTarget: (target) => {
      if (sameTarget(target, get().target)) return;
      set({ target, data: null, problem: null, ...(target === null ? { open: false } : {}) });
      if (target !== null) void get().load();
    },
    load: async () => {
      const target = get().target;
      if (target === null) return;
      const result = await teamApi.comments(target.ownerId, target.projectId);
      // Another design opened while this was asked: its answer is not this one's.
      if (!sameTarget(target, get().target)) return;
      if (result.ok) { set({ data: result.data, problem: null }); return; }
      set({ problem: isOffline(result) ? 'You’re offline. Comments show here once you’re back online.' : why(result) });
    },
    add: async (comment) => change(async (t) => {
      const result = await teamApi.addComment(t.ownerId, t.projectId, comment);
      return result.ok ? { ok: true } : result;
    }),
    edit: async (id, body) => change((t) => teamApi.editComment(t.ownerId, t.projectId, id, body)),
    remove: async (id) => change((t) => teamApi.deleteComment(t.ownerId, t.projectId, id)),
    resolve: async (id, resolved) => change((t) => teamApi.resolve(t.ownerId, t.projectId, id, resolved)),
    markRead: async (ids) => {
      const target = get().target;
      if (target === null || ids.length === 0) return;
      const result = await teamApi.markRead(target.ownerId, target.projectId, ids);
      if (!result.ok) return;
      const data = get().data;
      if (data !== null && sameTarget(target, get().target)) {
        const read = new Set(ids);
        set({ data: { ...data, comments: data.comments.map((c) => (read.has(c.id) ? { ...c, unread: false } : c)) } });
      }
    },
  };
});

/** Threads not resolved and not deleted, for the button's count. */
export function openThreadCount(data: CommentsAnswer | null): number {
  if (data === null) return 0;
  return data.comments.filter((c) => c.parentId === null && c.resolvedAt === null && !c.deleted).length;
}
