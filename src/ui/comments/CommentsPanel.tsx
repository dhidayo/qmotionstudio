import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  COMMENT_MAX, COMMENT_POLL_MS, bodyParts, canDeleteComment, canResolve, pinWords,
  type CommentsAnswer, type DesignComment, type TeamPerson,
} from '@/cloud/teamDesigns';
import { useTeamLink } from '@/cloud/teamLinks';
import { DEMO_TEMPLATE_ID, PLACEHOLDER_TEMPLATE_ID } from '@/document/defaults';
import { useEditor } from '@/state/store';
import { peekTemplate } from '@/templates/registry';
import { BottomSheet } from '@/ui/mobile/BottomSheet';
import { Icon } from '@/ui/mobile/Icon';
import { usePreviewClock } from '@/ui/shell/ClockProvider';
import { useLayout } from '@/ui/shell/useLayout';
import { openThreadCount, useComments } from './commentsState';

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
 * Plain text throughout: what people type is drawn as text, never as HTML.
 */

/** "Grace Example", or the address when there is no name. */
const labelOf = (person: TeamPerson): string => (person.name !== '' ? person.name : person.email);

function ago(at: number): string {
  const seconds = Math.max(0, Math.round((Date.now() - at) / 1000));
  if (seconds < 60) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${String(minutes)} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${String(hours)} h ago`;
  return new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

/* ── The button ─────────────────────────────────────────────────────────── */

/** Beside Export, on a team design only, with the number of open threads. */
export function CommentsButton({ phone = false }: { phone?: boolean }): React.JSX.Element | null {
  const projectId = useEditor((s) => s.project.id);
  const link = useTeamLink(projectId);
  const open = useComments((s) => s.open);
  const setOpen = useComments((s) => s.setOpen);
  const count = useComments((s) => openThreadCount(s.data));
  // Comments that mention this person and they have not read yet (D-205): shown in the accent, so they are seen.
  const unread = useComments((s) => s.data?.comments.filter((c) => c.unread).length ?? 0);
  if (link === null || link.lost === true) return null;
  const threads = `${unread === 0 ? '' : `, ${String(unread)} unread`}${count === 0 ? '' : `, ${String(count)} open ${count === 1 ? 'thread' : 'threads'}`}`;
  // Named by what it shows (WCAG 2.5.3): "Comments", then the count, said in words.
  return (
    <button
      type="button"
      onClick={() => { setOpen(!open); }}
      aria-expanded={open}
      title={`Comments${threads}`}
      data-comments-button
      className={phone
        ? 'relative grid size-11 shrink-0 place-items-center rounded-full text-ink'
        : 'ui-btn ui-btn--secondary relative gap-1.5'}
    >
      <Icon name="comment" size={phone ? 22 : 16} />
      <span className={phone ? 'sr-only' : undefined}>Comments</span>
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

/** Keeps the comments in step with the open design, and draws the panel or sheet. */
export function CommentsHost(): React.JSX.Element | null {
  const projectId = useEditor((s) => s.project.id);
  const link = useTeamLink(projectId);
  const open = useComments((s) => s.open);
  const setOpen = useComments((s) => s.setOpen);
  const setTarget = useComments((s) => s.setTarget);
  const load = useComments((s) => s.load);
  const phone = useLayout() === 'phone';

  const ownerId = link !== null && link.lost !== true ? link.ownerId : null;
  useEffect(() => {
    setTarget(ownerId === null ? null : { ownerId, projectId });
  }, [ownerId, projectId, setTarget]);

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
  if (!open || ownerId === null) return null;
  if (phone) {
    return (
      <BottomSheet title="Comments" tall onClose={closeSheet} closeLabel="Close comments">
        <CommentsBody />
      </BottomSheet>
    );
  }
  return <SidePanel onClose={close} />;
}

/**
 * Beside the picture on a computer or a tablet, under the top bar. Not
 * modal: the timeline and the picture stay usable while it is open. Focus
 * goes in when it opens, Escape closes it, and focus goes back to the
 * Comments button.
 */
function SidePanel({ onClose }: { onClose: () => void }): React.JSX.Element {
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
        <h2 id={titleId} ref={heading} tabIndex={-1} className="ui-dialog-title min-w-0 flex-1 outline-none">Comments</h2>
        <button type="button" onClick={onClose} aria-label="Close comments" className="ui-iconbtn size-9 shrink-0 rounded-full bg-sunk">
          <Icon name="close" size={18} />
        </button>
      </div>
      <div className="ui-dialog-body min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <CommentsBody />
      </div>
    </aside>
  );
}

/* ── The comments ───────────────────────────────────────────────────────── */

/**
 * Runs `then` once the open design's templates have arrived, two frames
 * after: a design just opened plays once from the start the frame its
 * template arrives (usePlayOnce), and a mention's pinned moment has to win.
 */
function whenDrawn(then: () => void): void {
  let tries = 0;
  const check = (): void => {
    const ready = useEditor.getState().project.scenes.every(({ templateId: id }) =>
      id === '' || id === DEMO_TEMPLATE_ID || id === PLACEHOLDER_TEMPLATE_ID || peekTemplate(id) !== null);
    // Ten seconds at most: a template that never comes does not hold the jump for ever.
    if (!ready && tries < 600) { tries += 1; requestAnimationFrame(check); return; }
    requestAnimationFrame(() => { requestAnimationFrame(then); });
  };
  check();
}

type Pin = { readonly sceneIndex: number | null; readonly timeMs: number | null };

function CommentsBody(): React.JSX.Element {
  const data = useComments((s) => s.data);
  const problem = useComments((s) => s.problem);
  const showResolved = useComments((s) => s.showResolved);
  const setShowResolved = useComments((s) => s.setShowResolved);
  const focusId = useComments((s) => s.focusId);
  const markRead = useComments((s) => s.markRead);
  const add = useComments((s) => s.add);
  const clock = usePreviewClock();
  const selectScene = useEditor((s) => s.selectScene);
  const [said, setSaid] = useState('');
  const toggleId = useId();

  /** Where the playhead is now: the comment's pin. */
  const here = useCallback((): Pin => ({
    sceneIndex: useEditor.getState().selectedScene,
    timeMs: clock === null ? null : Math.max(0, Math.round(clock.timeMs)),
  }), [clock]);

  /** Takes the picture to a comment's moment: its scene selected, the playhead stopped there. */
  const jump = useCallback((comment: Pick<DesignComment, 'sceneIndex' | 'timeMs'>): void => {
    clock?.pause();
    if (comment.sceneIndex !== null) selectScene(comment.sceneIndex);
    const at = comment.timeMs;
    if (at !== null && clock !== null) {
      // After the scene change has settled, which may move the playhead itself.
      whenDrawn(() => { clock.pause(); clock.seek(at); });
    }
    setSaid(`Moved to ${pinWords(comment.sceneIndex, comment.timeMs)}.`);
  }, [clock, selectScene]);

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
  const resolvedCount = threads.filter((t) => t.head.resolvedAt !== null).length;
  const shown = threads.filter((t) => showResolved || t.head.resolvedAt === null);

  // Reading a thread marks its mentions of you read.
  const unreadShown = useMemo(() => shown.flatMap((t) => [t.head, ...t.replies]).filter((c) => c.unread).map((c) => c.id), [shown]);
  const unreadKey = unreadShown.join(',');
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

  return (
    <div className="flex flex-col gap-3" data-comments>
      {problem !== null && <p role="alert" className="m-0 text-[12px] text-danger">{problem}</p>}
      <p className="sr-only" role="status" aria-live="polite">{said}</p>
      {data.me.canComment ? (
        <Composer
          people={data.people}
          meId={data.me.id}
          label={(pin) => `New comment at ${pinWords(pin.sceneIndex, pin.timeMs)}`}
          here={here}
          submitLabel="Comment"
          onSubmit={async (body, pin) => add({ body, sceneIndex: pin.sceneIndex, timeMs: pin.timeMs })}
        />
      ) : (
        <p className="m-0 text-[12px] text-ink-muted" data-comments-closed>Comments are read-only on this design now.</p>
      )}

      <div className="flex items-center justify-between gap-2">
        <p className="tabular m-0 text-[12px] text-ink-muted" data-open-threads>
          {threads.length - resolvedCount === 0 ? 'No open threads' : `${String(threads.length - resolvedCount)} open ${threads.length - resolvedCount === 1 ? 'thread' : 'threads'}`}
        </p>
        <label htmlFor={toggleId} className="flex min-h-11 cursor-pointer items-center gap-2 text-[12px] sm:min-h-0">
          <input id={toggleId} type="checkbox" checked={showResolved} onChange={(e) => { setShowResolved(e.target.checked); }} className="size-6 sm:size-4" data-show-resolved />
          Show resolved{resolvedCount > 0 ? ` (${String(resolvedCount)})` : ''}
        </label>
      </div>

      {shown.length === 0 && (
        <p className="ui-empty" data-comments-empty>
          {threads.length === 0 ? 'No comments yet. Each comment is pinned to the scene and the moment on screen when you post it.' : 'Every thread is resolved.'}
        </p>
      )}
      <ol className="m-0 flex list-none flex-col gap-2 p-0">
        {shown.map(({ head, replies }) => (
          <Thread key={head.id} head={head} replies={replies} data={data} onJump={jump} here={here} />
        ))}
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
          onCancel={() => { setReplying(false); }}
          onSubmit={async (body) => {
            const failed = await add({ body, parentId: head.id, sceneIndex: head.sceneIndex, timeMs: head.timeMs });
            if (failed === null) setReplying(false);
            return failed;
          }}
        />
      ) : (
        <div className="flex flex-wrap gap-1.5">
          {me.canComment && !head.deleted && (
            <button type="button" onClick={() => { setReplying(true); }} className="ui-btn ui-btn--secondary ui-btn--sm pointer-coarse:min-h-11" aria-label={`Reply to ${head.authorName}`}>
              Reply
            </button>
          )}
          {me.canComment && canResolve(me.role, head.authorId === me.id) && (
            <button
              type="button"
              onClick={() => { void resolve(head.id, !resolved).then(setProblem); }}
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
  const [confirming, setConfirming] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const me = data.me;
  const mine = comment.authorId === me.id;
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
        <span className="text-ink-muted">{ago(comment.createdAt)}{comment.editedAt !== null ? ' · edited' : ''}</span>
        {comment.unread && <span className="text-[11px] font-semibold text-ink">Mentions you</span>}
      </p>
      {editing ? (
        <div className="mt-1.5">
          <Composer
            people={data.people}
            meId={me.id}
            initial={comment.body}
            label={() => 'Change your comment'}
            here={() => ({ sceneIndex: comment.sceneIndex, timeMs: comment.timeMs })}
            submitLabel="Save"
            autoFocus
            onCancel={() => { setEditing(false); }}
            onSubmit={async (body) => {
              const failed = await edit(comment.id, body);
              if (failed === null) setEditing(false);
              return failed;
            }}
          />
        </div>
      ) : (
        <p className="m-0 mt-1 whitespace-pre-wrap text-[13px] leading-snug text-ink [overflow-wrap:anywhere]" data-comment-body>
          {bodyParts(comment.body).map((part, i) => (part.kind === 'text'
            ? <span key={i}>{part.text}</span>
            : <span key={i} className="rounded-sm bg-sunk px-0.5 font-semibold" data-mention={part.id}>@{nameOf(part.id)}</span>))}
        </p>
      )}
      {problem !== null && <p role="alert" className="m-0 mt-1 text-[12px] text-danger">{problem}</p>}
      {!editing && me.canComment && (mine || canDeleteComment(me.role, mine)) && (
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
                onClick={() => { void remove(comment.id).then((failed) => { setProblem(failed); setConfirming(false); }); }}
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

/* ── Writing, with @ for the team ───────────────────────────────────────── */

/** The text before the caret ends in "@query": the start of the @ and the words after it. */
function mentionQuery(text: string, caret: number): { start: number; query: string } | null {
  const match = /(^|\s)@([^\s@<>]{0,40})$/.exec(text.slice(0, caret));
  if (match === null) return null;
  return { start: caret - (match[2]?.length ?? 0) - 1, query: match[2] ?? '' };
}

/** "@Grace Example" in the box becomes `<@id>` in what is sent, for each person picked from the list. */
function encode(text: string, picked: ReadonlyMap<string, TeamPerson>): string {
  let out = text;
  for (const [label, person] of [...picked].sort((a, b) => b[0].length - a[0].length)) {
    out = out.split(`@${label}`).join(`<@${person.id}>`);
  }
  return out;
}

/** A stored body as the box shows it: each mention as "@Name". */
function decode(body: string, people: readonly TeamPerson[]): { text: string; picked: Map<string, TeamPerson> } {
  const byId = new Map(people.map((p) => [p.id, p]));
  const picked = new Map<string, TeamPerson>();
  const text = bodyParts(body).map((part) => {
    if (part.kind === 'text') return part.text;
    const person = byId.get(part.id);
    if (person === undefined) return '@someone';
    picked.set(labelOf(person), person);
    return `@${labelOf(person)}`;
  }).join('');
  return { text, picked };
}

function Composer({ people, meId, initial = '', label, here, submitLabel, onSubmit, onCancel, autoFocus = false }: {
  people: readonly TeamPerson[];
  meId: string;
  initial?: string;
  label: (pin: Pin) => string;
  here: () => Pin;
  submitLabel: string;
  onSubmit: (body: string, pin: Pin) => Promise<string | null>;
  onCancel?: () => void;
  autoFocus?: boolean;
}): React.JSX.Element {
  const start = useMemo(() => decode(initial, people), [initial, people]);
  const [text, setText] = useState(start.text);
  const [picked, setPicked] = useState(start.picked);
  const [query, setQuery] = useState<{ start: number; query: string } | null>(null);
  const [active, setActive] = useState(0);
  const [pin, setPin] = useState<Pin>(here);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const id = useId();

  useEffect(() => { if (autoFocus) box.current?.focus(); }, [autoFocus]);

  const matches = useMemo(() => {
    if (query === null) return [];
    const q = query.query.toLowerCase();
    return people.filter((p) => p.id !== meId && `${p.name} ${p.email}`.toLowerCase().includes(q)).slice(0, 6);
  }, [query, people, meId]);
  const listOpen = query !== null && matches.length > 0;

  const look = (value: string, caret: number): void => {
    setQuery(mentionQuery(value, caret));
    setActive(0);
  };

  const pick = (person: TeamPerson): void => {
    const el = box.current;
    if (el === null || query === null) return;
    const caret = el.selectionStart;
    const tag = `@${labelOf(person)} `;
    const next = `${text.slice(0, query.start)}${tag}${text.slice(caret)}`;
    setText(next);
    setPicked(new Map(picked).set(labelOf(person), person));
    setQuery(null);
    requestAnimationFrame(() => {
      el.focus();
      const at = query.start + tag.length;
      el.setSelectionRange(at, at);
    });
  };

  const length = encode(text, picked).length;
  const over = length > COMMENT_MAX;

  const submit = async (): Promise<void> => {
    const body = encode(text.trim(), picked);
    if (body.length === 0) { setProblem('Write a comment first.'); return; }
    if (over) { setProblem(`A comment can be up to ${COMMENT_MAX.toLocaleString('en-GB')} characters.`); return; }
    setBusy(true);
    setProblem(null);
    const where = here();
    const failed = await onSubmit(body, where);
    setBusy(false);
    if (failed !== null) { setProblem(failed); return; }
    setText('');
    setPicked(new Map());
  };

  return (
    <form
      className="flex flex-col gap-1.5"
      data-comment-composer
      onSubmit={(event) => { event.preventDefault(); void submit(); }}
    >
      <label htmlFor={`${id}-text`} className="text-[12px] font-semibold text-ink" data-comment-pin-label>{label(pin)}</label>
      <div className="relative">
        <textarea
          ref={box}
          id={`${id}-text`}
          value={text}
          rows={3}
          maxLength={COMMENT_MAX + 200}
          placeholder="Write a comment. Type @ to mention someone on your team."
          aria-describedby={`${id}-hint`}
          aria-autocomplete="list"
          aria-controls={listOpen ? `${id}-people` : undefined}
          aria-activedescendant={listOpen ? `${id}-person-${String(active)}` : undefined}
          aria-invalid={over || undefined}
          className="ui-field w-full resize-y px-2.5 py-2 text-[13px] leading-snug"
          data-comment-input
          onFocus={() => { setPin(here()); }}
          onChange={(event) => { setText(event.target.value); look(event.target.value, event.target.selectionStart); setProblem(null); }}
          onClick={(event) => { look(text, event.currentTarget.selectionStart); }}
          onKeyDown={(event) => {
            if (listOpen) {
              if (event.key === 'ArrowDown') { event.preventDefault(); setActive((active + 1) % matches.length); return; }
              if (event.key === 'ArrowUp') { event.preventDefault(); setActive((active - 1 + matches.length) % matches.length); return; }
              if (event.key === 'Enter' || event.key === 'Tab') {
                const person = matches[active];
                if (person !== undefined) { event.preventDefault(); pick(person); }
                return;
              }
              if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setQuery(null); return; }
            }
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); void submit(); }
            if (event.key === 'Escape' && onCancel !== undefined) { event.preventDefault(); event.stopPropagation(); onCancel(); }
          }}
        />
        {listOpen && (
          <ul
            id={`${id}-people`}
            role="listbox"
            aria-label="People on your team"
            data-mention-picker
            className="ui-menu absolute inset-x-0 top-full z-10 m-0 mt-1 flex list-none flex-col bg-panel p-1 shadow-lg"
          >
            {matches.map((person, i) => (
              <li
                key={person.id}
                id={`${id}-person-${String(i)}`}
                role="option"
                aria-selected={i === active}
                data-mention-option={person.email}
                onPointerDown={(event) => { event.preventDefault(); pick(person); }}
                className={`ui-menu-item flex min-h-11 cursor-pointer flex-col justify-center rounded-md px-2 py-1 ${i === active ? 'bg-sunk' : ''}`}
              >
                <span className="text-[13px] font-semibold text-ink">{labelOf(person)}</span>
                {person.name !== '' && <span className="text-[11px] text-ink-muted">{person.email}</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
      <p id={`${id}-hint`} className="tabular m-0 flex justify-between gap-2 text-[11px] text-ink-muted">
        <span>{listOpen ? `${String(matches.length)} ${matches.length === 1 ? 'person matches' : 'people match'}. Use the arrow keys and Enter to choose.` : 'Plain text. Ctrl+Enter or ⌘+Enter posts.'}</span>
        <span className={over ? 'text-danger' : ''}>{length.toLocaleString('en-GB')} / {COMMENT_MAX.toLocaleString('en-GB')}</span>
      </p>
      {problem !== null && <p role="alert" className="m-0 text-[12px] text-danger">{problem}</p>}
      <div className="flex justify-end gap-1.5">
        {onCancel !== undefined && (
          <button type="button" onClick={onCancel} className="ui-btn ui-btn--secondary ui-btn--sm pointer-coarse:min-h-11">Cancel</button>
        )}
        <button type="submit" disabled={busy || text.trim() === ''} className="ui-btn ui-btn--primary ui-btn--sm pointer-coarse:min-h-11" data-post-comment>
          {busy ? 'Posting…' : submitLabel}
        </button>
      </div>
    </form>
  );
}
