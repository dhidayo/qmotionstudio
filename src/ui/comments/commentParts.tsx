import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { COMMENT_MAX, bodyParts, pinWords, type TeamPerson } from '@/cloud/teamDesigns';
import { DEMO_TEMPLATE_ID, PLACEHOLDER_TEMPLATE_ID } from '@/document/defaults';
import { useEditor } from '@/state/store';
import { peekTemplate } from '@/templates/registry';
import { usePreviewClock } from '@/ui/shell/ClockProvider';
import { AttachButton, DraftList, useDrafts } from '@/messages/Attachments';
import type { Attachment } from '@/messages/attachmentRules';

/**
 * What team comments (D-202) and private notes (D-210) share: the writing
 * box, the time words, and going to a pinned moment.
 */

/** What a share hint says, in a private note's box and at the top of the notes. */
export const SHARE_HINT = 'Share this design with your team to tag members and work on it together.';

/** "Grace Example", or the address when there is no name. */
export const labelOf = (person: TeamPerson): string => (person.name !== '' ? person.name : person.email);

export function ago(at: number): string {
  const seconds = Math.max(0, Math.round((Date.now() - at) / 1000));
  if (seconds < 60) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${String(minutes)} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${String(hours)} h ago`;
  return new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

/**
 * Runs `then` once the open design's templates have arrived, two frames
 * after: a design just opened plays once from the start the frame its
 * template arrives (usePlayOnce), and a mention's pinned moment has to win.
 */
export function whenDrawn(then: () => void): void {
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

export type Pin = { readonly sceneIndex: number | null; readonly timeMs: number | null };

/**
 * Where the playhead is now (a new comment's or note's pin), and a jump to a
 * pinned moment: its scene selected, the playhead stopped there. `say` is
 * told what happened, for a screen reader.
 */
export function usePins(say: (words: string) => void): { here: () => Pin; jump: (pin: Pin) => void } {
  const clock = usePreviewClock();
  const selectScene = useEditor((s) => s.selectScene);
  const here = useCallback((): Pin => ({
    sceneIndex: useEditor.getState().selectedScene,
    timeMs: clock === null ? null : Math.max(0, Math.round(clock.timeMs)),
  }), [clock]);
  const jump = useCallback((pin: Pin): void => {
    clock?.pause();
    if (pin.sceneIndex !== null) selectScene(pin.sceneIndex);
    const at = pin.timeMs;
    if (at !== null && clock !== null) {
      // After the scene change has settled, which may move the playhead itself.
      whenDrawn(() => { clock.pause(); clock.seek(at); });
    }
    say(`Moved to ${pinWords(pin.sceneIndex, pin.timeMs)}.`);
  }, [clock, selectScene, say]);
  return { here, jump };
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

export function Composer({ people, meId, initial = '', label, here, submitLabel, onSubmit, onCancel, autoFocus = false, mentions = true, mentionHint = SHARE_HINT, attach = false }: {
  people: readonly TeamPerson[];
  meId: string;
  initial?: string;
  label: (pin: Pin) => string;
  here: () => Pin;
  submitLabel: string;
  /** `shown`: the files themselves, to show while it is sending. */
  onSubmit: (body: string, pin: Pin, attachmentIds: readonly string[], shown: readonly Attachment[]) => Promise<string | null>;
  /** Pictures, clips and sound can go with it (D-234): team comments, never private notes. */
  attach?: boolean;
  onCancel?: () => void;
  autoFocus?: boolean;
  /** False for a private note (D-210): typing @ says how to tag people (share the design) instead of listing them. */
  mentions?: boolean;
  /** What typing @ says when `mentions` is false. */
  mentionHint?: string;
}): React.JSX.Element {
  const noun = mentions ? 'comment' : 'note';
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
  const files = useDrafts();

  useEffect(() => { if (autoFocus) box.current?.focus(); }, [autoFocus]);

  const matches = useMemo(() => {
    if (query === null || !mentions) return [];
    const q = query.query.toLowerCase();
    return people.filter((p) => p.id !== meId && `${p.name} ${p.email}`.toLowerCase().includes(q)).slice(0, 6);
  }, [query, people, meId, mentions]);
  const listOpen = query !== null && matches.length > 0;
  // A private note: @ cannot tag anyone here, so the box says how.
  const shareHint = !mentions && query !== null;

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
    if (files.busy) { setProblem('Wait for your files to finish attaching.'); return; }
    if (body.length === 0 && files.ids.length === 0) { setProblem(`Write a ${noun} first.`); return; }
    if (over) { setProblem(`A ${noun} can be up to ${COMMENT_MAX.toLocaleString('en-GB')} characters.`); return; }
    setBusy(true);
    setProblem(null);
    const where = here();
    const ids = files.ids;
    const shown = files.ready;
    // A new one shows in the list at once (commentsState), so the box empties at once too; an edit is closed by its card.
    const fresh = initial === '';
    const kept = { text, picked, drafts: files.drafts };
    if (fresh) {
      setText('');
      setPicked(new Map());
      files.clear();
    }
    const failed = await onSubmit(body, where, ids, shown);
    setBusy(false);
    if (failed !== null) {
      // Not taken: the words and files come back with the reason, unless something new has been written meanwhile.
      if (fresh) {
        setText((now) => (now === '' ? kept.text : now));
        setPicked((now) => (now.size === 0 ? kept.picked : now));
        files.restore(kept.drafts);
      }
      setProblem(failed);
      return;
    }
    if (!fresh) {
      setText('');
      setPicked(new Map());
      files.clear();
    }
    // The button pressed is now disabled, with nothing to post: focus stays in the panel, in the box.
    box.current?.focus();
  };

  return (
    <form
      className="flex flex-col gap-1.5"
      data-comment-composer={mentions ? '' : 'note'}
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
          placeholder={mentions ? 'Write a comment. Type @ to mention someone on your team.' : 'Write a note to keep track of something.'}
          aria-describedby={shareHint ? `${id}-share ${id}-hint` : `${id}-hint`}
          aria-autocomplete={mentions ? 'list' : undefined}
          aria-controls={listOpen ? `${id}-people` : undefined}
          aria-activedescendant={listOpen ? `${id}-person-${String(active)}` : undefined}
          aria-invalid={over || undefined}
          className="ui-field w-full resize-y px-2.5 py-2 text-[13px] leading-snug"
          data-comment-input
          onFocus={() => { setPin(here()); }}
          onChange={(event) => { setText(event.target.value); look(event.target.value, event.target.selectionStart); setProblem(null); }}
          onClick={(event) => { look(text, event.currentTarget.selectionStart); }}
          // A picture pasted in is attached (D-234).
          onPaste={(event) => {
            const pasted = [...event.clipboardData.files];
            if (!attach || pasted.length === 0) return;
            event.preventDefault();
            files.add(pasted);
          }}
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
      {shareHint && (
        <p id={`${id}-share`} role="status" className="m-0 rounded-md bg-sunk px-2 py-1.5 text-[12px] text-ink" data-notes-share-hint>
          {mentionHint}
        </p>
      )}
      <p id={`${id}-hint`} className="tabular m-0 flex justify-between gap-2 text-[11px] text-ink-muted">
        <span>{listOpen ? `${String(matches.length)} ${matches.length === 1 ? 'person matches' : 'people match'}. Use the arrow keys and Enter to choose.` : `Plain text. Ctrl+Enter or ⌘+Enter ${mentions ? 'posts' : 'saves'}.`}</span>
        <span className={over ? 'text-danger' : ''}>{length.toLocaleString('en-GB')} / {COMMENT_MAX.toLocaleString('en-GB')}</span>
      </p>
      {problem !== null && <p role="alert" className="m-0 text-[12px] text-danger">{problem}</p>}
      {attach && <DraftList drafts={files.drafts} onRemove={files.remove} />}
      <div className="flex items-center justify-end gap-1.5">
        {attach && <span className="mr-auto"><AttachButton onFiles={files.add} disabled={busy} /></span>}
        {onCancel !== undefined && (
          <button type="button" onClick={onCancel} className="ui-btn ui-btn--secondary ui-btn--sm pointer-coarse:min-h-11">Cancel</button>
        )}
        <button type="submit" disabled={busy || files.busy || (text.trim() === '' && files.ids.length === 0)} className="ui-btn ui-btn--primary ui-btn--sm pointer-coarse:min-h-11" data-post-comment>
          {busy ? (mentions ? 'Posting…' : 'Saving…') : submitLabel}
        </button>
      </div>
    </form>
  );
}
