import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  COMMENT_POLL_MS, bodyParts, canDeleteComment, canResolve, pinWords,
  type CommentsAnswer, type DesignComment,
} from '@/cloud/teamDesigns';
import { useTeamLink, type TeamLink } from '@/cloud/teamLinks';
import { useEditor } from '@/state/store';
import { BottomSheet } from '@/ui/mobile/BottomSheet';
import { Icon } from '@/ui/mobile/Icon';
import { useLayout } from '@/ui/shell/useLayout';
import { Composer, ago, labelOf, usePins, type Pin } from './commentParts';
import { isPending, openThreadCount, useComments } from './commentsState';
import { NOT_KEPT, openNoteCount, useNotes } from './notesState';
import { Audience, NoteItem, NotesBody, type Who } from './PrivateNotes';
import { AttachmentList } from '@/messages/Attachments';

/**
 * Comments on a team design (D-202).
 *
 * The owner: "every design may have comment section where collaborators can
 * tag members to pass instructions." A Comments button beside Export opens
 * them: a panel at the side on a computer or a tablet, so the picture and the
 * timeline stay in reach, and a sheet on a phone. Each new comment is pinned
 * to the scene and the moment on screen when it is posted; a thread's
 * "Scene 2 · 0:04" takes the playhead there. Typing @ lists the team.
 *
 * On a design that is not shared, the same button and panel hold private
 * notes kept on this device only (D-210, ./PrivateNotes).
 *
 * Plain text throughout: what people type is drawn as text, never as HTML.
 */

/** A design shared with the team now: its comments are the team's. Any other design has private notes. */
export const isShared = (link: TeamLink | null): boolean => link !== null && link.lost !== true;

/* ── The button ─────────────────────────────────────────────────────────── */

/**
 * Beside Export, on every design (D-210): on a team design with the number
 * of open threads, on any other with the number of open private notes.
 */
export function CommentsButton({ phone = false }: { phone?: boolean }): React.JSX.Element {
  const projectId = useEditor((s) => s.project.id);
  const shared = isShared(useTeamLink(projectId));
  const open = useComments((s) => s.open);
  const setOpen = useComments((s) => s.setOpen);
  const threadCount = useComments((s) => openThreadCount(s.data));
  const noteCount = useNotes((s) => openNoteCount(s.notes));
  // Comments that mention this person and they have not read yet (D-205): shown in the accent, so they are seen.
  const teamUnread = useComments((s) => s.data?.comments.filter((c) => c.unread).length ?? 0);
  // A shared design's private notes (D-210) are open items too: counted with the team's threads.
  const count = shared ? threadCount + noteCount : noteCount;
  const unread = shared ? teamUnread : 0;
  const things = shared ? (count === 1 ? 'item' : 'items') : (count === 1 ? 'note' : 'notes');
  const threads = `${unread === 0 ? '' : `, ${String(unread)} unread`}${count === 0 ? '' : `, ${String(count)} open ${things}`}`;
  // Named by what it shows (WCAG 2.5.3): "Comments", then the count, said in words.
  return (
    <button
      type="button"
      onClick={() => { setOpen(!open); }}
      aria-expanded={open}
      title={`Comments${threads}`}
      data-comments-button={shared ? 'team' : 'notes'}
      className={phone
        ? 'relative grid size-11 shrink-0 place-items-center rounded-full text-ink max-[379px]:w-9'
        : 'ui-btn ui-btn--secondary relative gap-1.5'}
    >
      <Icon name="comment" size={phone ? 22 : 16} />
      {/* The word from 1280 pixels up (D-218); below that the bubble and its count, still named Comments. */}
      <span className={phone ? 'sr-only' : 'max-xl:sr-only'}>Comments</span>
      {count > 0 && unread === 0 && (
        <span
          aria-hidden
          data-comments-count
          className={`tabular grid min-w-[18px] place-items-center rounded-full px-1 text-[11px] font-semibold leading-[18px] ${phone ? 'absolute right-0.5 top-0.5' : ''}`}
          style={{ background: 'var(--chip-on-bg)', color: 'var(--chip-on-ink)' }}
        >
          {count}
        </span>
      )}
      {unread > 0 && (
        // Unread first: the number that asks for something (D-205). The open threads are still said, and in the title.
        <span
          aria-hidden
          data-comments-unread={unread}
          className={`tabular grid min-w-[18px] place-items-center rounded-full px-1 text-[11px] font-semibold leading-[18px] ${phone ? 'absolute right-0.5 top-0.5' : ''}`}
          style={{ background: 'var(--c-accent)', color: 'var(--c-accent-ink)' }}
        >
          {unread}
        </span>
      )}
      {threads !== '' && <span className="sr-only">{threads}</span>}
    </button>
  );
}

/* ── The host: what is open, asking again, and the panel ────────────────── */

/** Keeps the comments and private notes in step with the open design, and draws the panel or sheet. */
export function CommentsHost(): React.JSX.Element | null {
  const projectId = useEditor((s) => s.project.id);
  const link = useTeamLink(projectId);
  const open = useComments((s) => s.open);
  const setOpen = useComments((s) => s.setOpen);
  const setTarget = useComments((s) => s.setTarget);
  const load = useComments((s) => s.load);
  const loadNotes = useNotes((s) => s.load);
  const phone = useLayout() === 'phone';

  const ownerId = link !== null && isShared(link) ? link.ownerId : null;
  useEffect(() => {
    setTarget(ownerId === null ? null : { ownerId, projectId });
  }, [ownerId, projectId, setTarget]);
  // The open design's private notes, read as it opens so the button can count them (D-210).
  useEffect(() => { void loadNotes(projectId); }, [projectId, loadNotes]);

  // While the panel is open and the tab is visible: every 25 seconds, and on coming back to the tab.
  useEffect(() => {
    if (!open) return undefined;
    const ask = (): void => { if (document.visibilityState === 'visible') void load(); };
    ask();
    const timer = window.setInterval(ask, COMMENT_POLL_MS);
    document.addEventListener('visibilitychange', ask);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', ask); };
  }, [open, load]);

  const close = useCallback(() => { setOpen(false); }, [setOpen]);
  // The sheet gives focus back to what had it when it opened, which for a mention's link is nothing: the button, then.
  const closeSheet = useCallback(() => {
    setOpen(false);
    requestAnimationFrame(() => { document.querySelector<HTMLElement>('[data-comments-button]')?.focus(); });
  }, [setOpen]);
  if (!open) return null;
  const title = ownerId === null ? 'Private notes' : 'Comments';
  const body = ownerId === null ? <NotesBody /> : <CommentsBody />;
  if (phone) {
    return (
      <BottomSheet title={title} tall onClose={closeSheet} closeLabel={`Close ${title.toLowerCase()}`}>
        {body}
      </BottomSheet>
    );
  }
  return <SidePanel title={title} onClose={close}>{body}</SidePanel>;
}

/**
 * Beside the picture on a computer or a tablet, under the top bar. Not
 * modal: the timeline and the picture stay usable while it is open. Focus
 * goes in when it opens, Escape closes it, and focus goes back to the
 * Comments button.
 */
function SidePanel({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }): React.JSX.Element {
  const box = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  useEffect(() => {
    const returnTo = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    heading.current?.focus();
    return () => {
      const button = document.querySelector<HTMLElement>('[data-comments-button]');
      (button ?? returnTo)?.focus();
    };
  }, []);
  return (
    <aside
      ref={box}
      aria-labelledby={titleId}
      data-comments-panel
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); onClose(); }
      }}
      className="glass ui-dialog fixed right-3 z-40 flex w-[380px] max-w-[calc(100vw-24px)] flex-col"
      style={{ top: 'calc(var(--h-topbar) + env(safe-area-inset-top, 0px) + 8px)', bottom: 12 }}
    >
      <div className="ui-dialog-head">
        <h2 id={titleId} ref={heading} tabIndex={-1} className="ui-dialog-title min-w-0 flex-1 outline-none">{title}</h2>
        <button type="button" onClick={onClose} aria-label={`Close ${title.toLowerCase()}`} className="ui-iconbtn size-9 shrink-0 rounded-full bg-sunk">
          <Icon name="close" size={18} />
        </button>
      </div>
      <div className="ui-dialog-body min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {children}
      </div>
    </aside>
  );
}

/* ── The comments ───────────────────────────────────────────────────────── */

function CommentsBody(): React.JSX.Element {
  const data = useComments((s) => s.data);
  const problem = useComments((s) => s.problem);
  const showResolved = useComments((s) => s.showResolved);
  const setShowResolved = useComments((s) => s.setShowResolved);
  const focusId = useComments((s) => s.focusId);
  const markRead = useComments((s) => s.markRead);
  const add = useComments((s) => s.add);
  const notes = useNotes((s) => s.notes);
  const addNote = useNotes((s) => s.add);
  // Who a new comment is for (D-210): the team, every time the panel opens; or only this person, on this device.
  const [chosen, setChosen] = useState<Who>('team');
  const [said, setSaid] = useState('');
  const toggleId = useId();
  /** Where the playhead is now (a new comment's pin), and the way to a comment's moment. */
  const { here, jump } = usePins(setSaid);

  const threads = useMemo(() => {
    if (data === null) return [];
    const replies = new Map<string, DesignComment[]>();
    for (const c of data.comments) {
      if (c.parentId === null) continue;
      replies.set(c.parentId, [...(replies.get(c.parentId) ?? []), c]);
    }
    return data.comments
      .filter((c) => c.parentId === null)
      .map((head) => ({ head, replies: replies.get(head.id) ?? [] }))
      // Newest threads first; a thread's replies read in order under it.
      .reverse();
  }, [data]);
  const allNotes = notes ?? [];
  const openThreads = threads.filter((t) => t.head.resolvedAt === null).length;
  const openNotes = allNotes.filter((n) => n.resolvedAt === null).length;
  const resolvedCount = threads.length - openThreads + allNotes.length - openNotes;
  const shown = threads.filter((t) => showResolved || t.head.resolvedAt === null);
  /** The team's threads and this person's private notes, newest first. */
  const items = [
    ...shown.map((t) => ({ kind: 'thread' as const, at: t.head.createdAt, thread: t })),
    ...allNotes.filter((n) => showResolved || n.resolvedAt === null).map((n) => ({ kind: 'note' as const, at: n.createdAt, note: n })),
  ].sort((a, b) => b.at - a.at);

  // Reading a thread marks its mentions of you read.
  const unreadKey = shown.flatMap((t) => [t.head, ...t.replies]).filter((c) => c.unread).map((c) => c.id).join(',');
  useEffect(() => {
    if (unreadKey === '') return;
    void markRead(unreadKey.split(','));
  }, [unreadKey, markRead]);

  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  // A mention's link: the comment comes into view, and the picture goes to its moment.
  useEffect(() => {
    if (focusId === null || data === null) return;
    const comment = data.comments.find((c) => c.id === focusId);
    // On the next frame: the thread may first have to be shown among the resolved ones. Not
    // cancelled when focusId clears just below, which re-runs this effect; only when the panel goes.
    requestAnimationFrame(() => {
      if (!mounted.current) return;
      if (comment === undefined) { setSaid('That comment is not on this design any more.'); return; }
      const head = comment.parentId === null ? comment : data.comments.find((c) => c.id === comment.parentId);
      if (head !== undefined && head.resolvedAt !== null) setShowResolved(true);
      jump(head ?? comment);
      requestAnimationFrame(() => {
        const card = document.querySelector<HTMLElement>(`[data-comment-id="${CSS.escape(comment.id)}"]`);
        card?.scrollIntoView({ block: 'center' });
        card?.focus();
      });
    });
    useComments.setState({ focusId: null });
  }, [focusId, data, jump, setShowResolved]);

  if (data === null) {
    return <p className="ui-empty" role="status">{problem ?? 'Reading the comments…'}</p>;
  }
  // Someone who may not comment any more can still keep a note.
  const who: Who = data.me.canComment ? chosen : 'me';

  return (
    <div className="flex flex-col gap-3" data-comments>
      {problem !== null && <p role="alert" className="m-0 text-[12px] text-danger">{problem}</p>}
      <p className="sr-only" role="status" aria-live="polite">{said}</p>
      {!data.me.canComment && (
        <p className="m-0 text-[12px] text-ink-muted" data-comments-closed>Comments are read-only on this design now. You can still add a note only you can see.</p>
      )}
      <Audience who={who} teamAllowed={data.me.canComment} onChange={setChosen} />
      {who === 'team' ? (
        <Composer
          key="team"
          people={data.people}
          meId={data.me.id}
          label={(pin) => `New comment at ${pinWords(pin.sceneIndex, pin.timeMs)}`}
          here={here}
          submitLabel="Comment"
          attach
          onSubmit={async (body, pin, attachmentIds, shown) => add({ body, sceneIndex: pin.sceneIndex, timeMs: pin.timeMs, ...(attachmentIds.length > 0 ? { attachmentIds } : {}) }, shown)}
        />
      ) : (
        <Composer
          key="me"
          people={[]}
          meId=""
          mentions={false}
          mentionHint="Switch to Team to tag someone."
          label={(pin) => `New private note at ${pinWords(pin.sceneIndex, pin.timeMs)}`}
          here={here}
          submitLabel="Add note"
          // Kept on this device only: never sent anywhere (D-210).
          onSubmit={async (body, pin) => { const failed = await addNote(body, pin); return failed === NOT_KEPT ? null : failed; }}
        />
      )}

      <div className="flex items-center justify-between gap-2">
        <p className="tabular m-0 text-[12px] text-ink-muted" data-open-threads>
          {openThreads === 0 ? 'No open threads' : `${String(openThreads)} open ${openThreads === 1 ? 'thread' : 'threads'}`}
          {openNotes > 0 && `, ${String(openNotes)} private ${openNotes === 1 ? 'note' : 'notes'}`}
        </p>
        <label htmlFor={toggleId} className="flex min-h-11 cursor-pointer items-center gap-2 text-[12px] sm:min-h-0">
          <input id={toggleId} type="checkbox" checked={showResolved} onChange={(e) => { setShowResolved(e.target.checked); }} className="size-6 sm:size-4" data-show-resolved />
          Show resolved{resolvedCount > 0 ? ` (${String(resolvedCount)})` : ''}
        </label>
      </div>

      {items.length === 0 && (
        <p className="ui-empty" data-comments-empty>
          {threads.length + allNotes.length === 0 ? 'No comments yet. Each comment is pinned to the scene and the moment on screen when you post it.' : 'Every thread is resolved.'}
        </p>
      )}
      <ol className="m-0 flex list-none flex-col gap-2 p-0">
        {items.map((item) => (item.kind === 'thread'
          ? <Thread key={item.thread.head.id} head={item.thread.head} replies={item.thread.replies} data={data} onJump={jump} here={here} />
          // A private note among the team's comments: marked Only you, on a muted background (D-210).
          : <NoteItem key={item.note.id} note={item.note} onJump={jump} marked />))}
      </ol>
    </div>
  );
}

function Thread({ head, replies, data, onJump, here }: {
  head: DesignComment;
  replies: readonly DesignComment[];
  data: CommentsAnswer;
  onJump: (comment: DesignComment) => void;
  here: () => Pin;
}): React.JSX.Element {
  const resolve = useComments((s) => s.resolve);
  const add = useComments((s) => s.add);
  const [replying, setReplying] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const me = data.me;
  const resolved = head.resolvedAt !== null;
  const pin = pinWords(head.sceneIndex, head.timeMs);
  return (
    <li
      className={`ui-row flex flex-col gap-2 px-3 py-2.5 ${resolved ? 'opacity-80' : ''}`}
      data-thread={head.id}
      data-thread-resolved={resolved ? '' : undefined}
    >
      <button
        type="button"
        onClick={() => { onJump(head); }}
        aria-label={`Go to ${pin}`}
        data-comment-pin
        className="ui-chip tabular h-7 self-start px-2.5 text-[11px] font-semibold pointer-coarse:min-h-11"
      >
        {pin}
      </button>
      <CommentCard comment={head} data={data} />
      {replies.length > 0 && (
        <ol className="m-0 flex list-none flex-col gap-2 border-l-2 border-edge-strong p-0 pl-3" aria-label={`Replies to ${head.authorName}`}>
          {replies.map((reply) => <li key={reply.id}><CommentCard comment={reply} data={data} /></li>)}
        </ol>
      )}
      {resolved && <p className="m-0 text-[11px] text-ink-muted">Resolved{head.resolvedByName === null ? '' : ` by ${head.resolvedByName}`}.</p>}
      {problem !== null && <p role="alert" className="m-0 text-[12px] text-danger">{problem}</p>}
      {replying ? (
        <Composer
          people={data.people}
          meId={me.id}
          label={() => `Reply to ${head.authorName}`}
          here={here}
          submitLabel="Reply"
          autoFocus
          attach
          onCancel={() => { setReplying(false); }}
          onSubmit={async (body, _pin, attachmentIds, shown) => {
            // The reply shows in the thread at once; refused, the box opens again with the words and the reason.
            const failed = await add({ body, parentId: head.id, sceneIndex: head.sceneIndex, timeMs: head.timeMs, ...(attachmentIds.length > 0 ? { attachmentIds } : {}) }, shown);
            if (failed === null) setReplying(false);
            return failed;
          }}
        />
      ) : !isPending(head) && (
        <div className="flex flex-wrap gap-1.5">
          {me.canComment && !head.deleted && (
            <button type="button" onClick={() => { setReplying(true); }} className="ui-btn ui-btn--secondary ui-btn--sm pointer-coarse:min-h-11" aria-label={`Reply to ${head.authorName}`}>
              Reply
            </button>
          )}
          {me.canComment && canResolve(me.role, head.authorId === me.id) && (
            <button
              type="button"
              onClick={() => { setProblem(null); void resolve(head.id, !resolved).then(setProblem); }}
              className="ui-btn ui-btn--secondary ui-btn--sm pointer-coarse:min-h-11"
              data-resolve-thread
            >
              {resolved ? 'Reopen' : 'Resolve'}
            </button>
          )}
        </div>
      )}
    </li>
  );
}

function CommentCard({ comment, data }: { comment: DesignComment; data: CommentsAnswer }): React.JSX.Element {
  const edit = useComments((s) => s.edit);
  const remove = useComments((s) => s.remove);
  const [editing, setEditing] = useState(false);
  // Words of an edit the server did not take, to try again with.
  const [retry, setRetry] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const me = data.me;
  const mine = comment.authorId === me.id;
  const pending = isPending(comment);
  const people = useMemo(() => new Map(data.people.map((p) => [p.id, p])), [data.people]);
  const nameOf = (id: string): string => { const p = people.get(id); return p === undefined ? 'someone' : labelOf(p); };

  if (comment.deleted) {
    return <p className="m-0 text-[12px] italic text-ink-muted" data-comment-id={comment.id} tabIndex={-1}>This comment was deleted.</p>;
  }
  return (
    <article
      data-comment-id={comment.id}
      data-comment-unread={comment.unread ? '' : undefined}
      tabIndex={-1}
      aria-label={`${comment.authorName}, ${ago(comment.createdAt)}`}
      className={`rounded-md outline-offset-2 ${comment.unread ? 'bg-accent-soft px-2 py-1.5' : ''}`}
    >
      <p className="m-0 flex flex-wrap items-baseline gap-x-2 text-[12px]">
        <span className="font-semibold text-ink">{comment.authorName}</span>
        <span className="text-ink-muted" data-comment-pending={pending ? '' : undefined}>{pending ? 'Sending…' : `${ago(comment.createdAt)}${comment.editedAt !== null ? ' · edited' : ''}`}</span>
        {comment.unread && <span className="text-[11px] font-semibold text-ink">Mentions you</span>}
      </p>
      {editing ? (
        <div className="mt-1.5">
          <Composer
            people={data.people}
            meId={me.id}
            initial={retry ?? comment.body}
            label={() => 'Change your comment'}
            here={() => ({ sceneIndex: comment.sceneIndex, timeMs: comment.timeMs })}
            submitLabel="Save"
            autoFocus
            onCancel={() => { setEditing(false); setRetry(null); }}
            onSubmit={async (body) => {
              // The new words show at once; refused, they come back in the box with the reason.
              setEditing(false);
              setProblem(null);
              const failed = await edit(comment.id, body);
              setRetry(failed === null ? null : body);
              if (failed !== null) { setEditing(true); setProblem(failed); }
              return null;
            }}
          />
        </div>
      ) : (
        <>
          {(comment.body !== '' || (comment.attachments ?? []).length === 0) && (
            <p className="m-0 mt-1 whitespace-pre-wrap text-[13px] leading-snug text-ink [overflow-wrap:anywhere]" data-comment-body>
              {bodyParts(comment.body).map((part, i) => (part.kind === 'text'
                ? <span key={i}>{part.text}</span>
                : <span key={i} className="rounded-sm bg-sunk px-0.5 font-semibold" data-mention={part.id}>@{nameOf(part.id)}</span>))}
            </p>
          )}
          {/* Files on the comment (D-234). */}
          <AttachmentList attachments={comment.attachments} />
        </>
      )}
      {problem !== null && <p role="alert" className="m-0 mt-1 text-[12px] text-danger">{problem}</p>}
      {!editing && !pending && me.canComment && (mine || canDeleteComment(me.role, mine)) && (
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {mine && (
            <button type="button" onClick={() => { setEditing(true); }} className="ui-btn ui-btn--quiet ui-btn--sm pointer-coarse:min-h-11" aria-label="Edit your comment">
              Edit
            </button>
          )}
          {canDeleteComment(me.role, mine) && (confirming ? (
            <span role="group" aria-label="Confirm deleting this comment" className="flex gap-1.5">
              <button
                type="button"
                onClick={() => { setConfirming(false); setProblem(null); void remove(comment.id).then(setProblem); }}
                className="ui-btn ui-btn--danger ui-btn--sm pointer-coarse:min-h-11"
              >
                Delete
              </button>
              <button type="button" onClick={() => { setConfirming(false); }} className="ui-btn ui-btn--secondary ui-btn--sm pointer-coarse:min-h-11">Keep</button>
            </span>
          ) : (
            <button
              type="button"
              onClick={() => { setConfirming(true); }}
              className="ui-btn ui-btn--quiet ui-btn--sm pointer-coarse:min-h-11"
              aria-label={mine ? 'Delete your comment' : `Delete ${comment.authorName}’s comment`}
            >
              Delete
            </button>
          ))}
        </div>
      )}
    </article>
  );
}
