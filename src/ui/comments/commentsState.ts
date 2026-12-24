import { create } from 'zustand';
import { isOffline } from '@/cloud/api';
import { teamApi, type NewComment } from '@/cloud/teamApi';
import type { CommentsAnswer, DesignComment } from '@/cloud/teamDesigns';
import type { Attachment } from '@/messages/attachmentRules';

/**
 * The open design's comments (D-202): whether the panel is open, what the
 * server last said, and the calls that change them. One design at a time,
 * the one open in the studio; asked for when it opens, and every 25 seconds
 * while the panel is open and the tab is visible (CommentsHost).
 *
 * Every change shows at once, before the server answers (performance pass,
 * 24 December 2026): a new comment appears marked as sending, an edit,
 * deletion or resolve shows straight away. If the server refuses, only that
 * change is undone, and the reason is given. Reading again waits while a
 * change is on its way, so an answer from before it cannot undo it.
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
  /** `shown`: the files to show on it while it is sending (they are sent by id in `comment`). */
  add: (comment: NewComment, shown?: readonly Attachment[]) => Promise<string | null>;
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

/** A comment shown before the server has it. */
export const PENDING_PREFIX = 'local-';
export const isPending = (comment: DesignComment): boolean => comment.id.startsWith(PENDING_PREFIX);

type Outcome = { ok: true } | { ok: false; code: string; message: string; status: number };

/** `data` with comment `id` replaced by `to`, added if it is new, or taken out when `to` is null. */
function withComment(data: CommentsAnswer, id: string, to: DesignComment | null): CommentsAnswer {
  if (to === null) return { ...data, comments: data.comments.filter((c) => c.id !== id) };
  const known = data.comments.some((c) => c.id === id);
  return { ...data, comments: known ? data.comments.map((c) => (c.id === id ? to : c)) : [...data.comments, to] };
}

export const useComments = create<CommentsState>((set, get) => {
  let inFlight = 0;

  /**
   * Shows comment `id` as `next` makes it, then asks the server. Refused, only
   * that comment goes back to how it was. Once nothing else is on its way, the
   * comments are read again. The error's words, or null.
   */
  const change = async (id: string, next: (before: DesignComment | null) => DesignComment | null, run: (target: CommentsTarget) => Promise<Outcome>): Promise<string | null> => {
    const target = get().target;
    if (target === null) return 'Open a team design first.';
    const shown = get().data;
    const before = shown?.comments.find((c) => c.id === id) ?? null;
    if (shown !== null) set({ data: withComment(shown, id, next(before)) });
    inFlight += 1;
    let result: Outcome;
    try {
      result = await run(target);
    } catch {
      result = { ok: false, code: 'UNREACHABLE', message: '', status: 0 };
    } finally {
      inFlight -= 1;
    }
    if (!result.ok) {
      const now = get().data;
      if (now !== null && sameTarget(target, get().target)) set({ data: withComment(now, id, before) });
      if (inFlight === 0) void get().load();
      return why(result);
    }
    if (inFlight === 0) await get().load();
    return null;
  };

  const myName = (data: CommentsAnswer | null): string => {
    const me = data?.people.find((p) => p.id === data.me.id);
    return me === undefined ? 'You' : me.name !== '' ? me.name : me.email;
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
      // A change on its way reads them again itself when it is done.
      if (target === null || inFlight > 0) return;
      const result = await teamApi.comments(target.ownerId, target.projectId);
      // Another design opened while this was asked: its answer is not this one's. A change started meanwhile: this answer is older.
      if (!sameTarget(target, get().target) || inFlight > 0) return;
      if (result.ok) { set({ data: result.data, problem: null }); return; }
      set({ problem: isOffline(result) ? 'You’re offline. Comments show here once you’re back online.' : why(result) });
    },
    add: async (comment, shown = []) => {
      const data = get().data;
      const local: DesignComment = {
        id: `${PENDING_PREFIX}${crypto.randomUUID()}`,
        parentId: comment.parentId ?? null,
        authorId: data?.me.id ?? '',
        authorName: myName(data),
        body: comment.body,
        sceneIndex: comment.sceneIndex,
        timeMs: comment.timeMs,
        createdAt: Date.now(),
        editedAt: null,
        deleted: false,
        resolvedAt: null,
        resolvedByName: null,
        unread: false,
        attachments: shown,
      };
      return change(local.id, () => local, async (t) => {
        const result = await teamApi.addComment(t.ownerId, t.projectId, comment);
        return result.ok ? { ok: true } : result;
      });
    },
    edit: async (id, body) => change(id, (c) => (c === null ? null : { ...c, body, editedAt: Date.now() }), (t) => teamApi.editComment(t.ownerId, t.projectId, id, body)),
    remove: async (id) => change(id, (c) => (c === null ? null : { ...c, body: '', deleted: true, attachments: [] }), (t) => teamApi.deleteComment(t.ownerId, t.projectId, id)),
    resolve: async (id, resolved) => change(
      id,
      (c) => (c === null ? null : { ...c, resolvedAt: resolved ? Date.now() : null, resolvedByName: resolved ? myName(get().data) : null }),
      (t) => teamApi.resolve(t.ownerId, t.projectId, id, resolved),
    ),
    markRead: async (ids) => {
      const target = get().target;
      if (target === null || ids.length === 0) return;
      // Shown as read at once; if the server did not take it, the next reading brings the mark back.
      const data = get().data;
      if (data !== null) {
        const read = new Set(ids);
        set({ data: { ...data, comments: data.comments.map((c) => (read.has(c.id) ? { ...c, unread: false } : c)) } });
      }
      await teamApi.markRead(target.ownerId, target.projectId, ids);
    },
  };
});

/** Threads not resolved and not deleted, for the button's count. */
export function openThreadCount(data: CommentsAnswer | null): number {
  if (data === null) return 0;
  return data.comments.filter((c) => c.parentId === null && c.resolvedAt === null && !c.deleted).length;
}
