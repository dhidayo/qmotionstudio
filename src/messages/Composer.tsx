import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { MESSAGE_MAX } from './rules';
import { AttachButton, DraftList, useDrafts } from './Attachments';
import type { Attachment } from './attachmentRules';
import { decodeMentions, encodeMentions, labelOf, mentionQuery, type MentionPerson } from './mentionText';

/**
 * Writing a message (D-206). Plain text; @ lists the people who can read the
 * conversation, chosen by the arrow keys and Enter or by pointer. On a
 * computer Enter sends and Shift+Enter starts a new line; on a touch screen
 * Enter is a new line and Send sends. A message that could not be sent stays
 * in the box with the reason under it.
 */

/** A touch screen: Enter makes a new line there, as people expect of a phone's keyboard. */
const coarse = (): boolean => typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;

export function Composer({ people, meId, initial = '', label, placeholder, submitLabel = 'Send', onSubmit, onCancel, autoFocus = false, disabledReason = null, attach = false }: {
  readonly people: readonly MentionPerson[];
  readonly meId: string;
  readonly initial?: string;
  readonly label: string;
  readonly placeholder: string;
  readonly submitLabel?: string;
  /** Null when sent; the reason it was not, otherwise. With the files attached (D-234), when `attach` is on. */
  /** `shown`: the files themselves, to show on the message while it is sending. */
  readonly onSubmit: (body: string, attachmentIds: readonly string[], shown: readonly Attachment[]) => Promise<string | null>;
  /** Pictures, clips and sound can go with it (D-234). */
  readonly attach?: boolean;
  readonly onCancel?: () => void;
  readonly autoFocus?: boolean;
  /** Why nothing can be written here, or null. */
  readonly disabledReason?: string | null;
}): React.JSX.Element {
  const start = useMemo(() => decodeMentions(initial, people), [initial, people]);
  const [text, setText] = useState(start.text);
  const [picked, setPicked] = useState(start.picked);
  const [query, setQuery] = useState<{ start: number; query: string } | null>(null);
  const [active, setActive] = useState(0);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const id = useId();
  const files = useDrafts();

  useEffect(() => { if (autoFocus) box.current?.focus(); }, [autoFocus]);

  // One line to begin with, growing with what is written, up to a few lines (D-234).
  useEffect(() => {
    const el = box.current;
    if (el === null) return;
    el.style.height = 'auto';
    el.style.height = `${String(Math.min(el.scrollHeight + 2, 168))}px`;
  }, [text]);

  const matches = useMemo(() => {
    if (query === null) return [];
    const q = query.query.toLowerCase();
    return people.filter((p) => p.id !== meId && `${p.name} ${p.email}`.toLowerCase().includes(q)).slice(0, 6);
  }, [query, people, meId]);
  const listOpen = query !== null && matches.length > 0;

  const look = (value: string, caret: number): void => { setQuery(mentionQuery(value, caret)); setActive(0); };

  const pick = (person: MentionPerson): void => {
    const el = box.current;
    if (el === null || query === null) return;
    const tag = `@${labelOf(person)} `;
    const next = `${text.slice(0, query.start)}${tag}${text.slice(el.selectionStart)}`;
    setText(next);
    setPicked(new Map(picked).set(labelOf(person), person));
    setQuery(null);
    requestAnimationFrame(() => {
      el.focus();
      const at = query.start + tag.length;
      el.setSelectionRange(at, at);
    });
  };

  const length = encodeMentions(text, picked).trim().length;
  const over = length > MESSAGE_MAX;
  const near = length > MESSAGE_MAX - 400;

  const submit = async (): Promise<void> => {
    if (busy) return;
    const body = encodeMentions(text.trim(), picked);
    if (files.busy) { setProblem('Wait for your files to finish attaching.'); return; }
    if (body.length === 0 && files.ids.length === 0) { setProblem('Write a message first.'); return; }
    if (over) { setProblem(`A message can be up to ${MESSAGE_MAX.toLocaleString('en-GB')} characters.`); return; }
    setBusy(true);
    setProblem(null);
    const ids = files.ids;
    const shown = files.ready;
    // A new message shows in the conversation at once, so the box empties at once too; an edit is closed by its message.
    const fresh = initial === '';
    const kept = { text, picked, drafts: files.drafts };
    if (fresh) {
      setText('');
      setPicked(new Map());
      files.clear();
    }
    const failed = await onSubmit(body, ids, shown);
    setBusy(false);
    if (failed !== null) {
      // Not sent: the words and files come back with the reason, unless something new has been written meanwhile.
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
    box.current?.focus();
  };

  if (disabledReason !== null) {
    return <p className="ib-closed" data-composer-closed>{disabledReason}</p>;
  }

  return (
    <form className="ib-composer" data-message-composer onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      <label htmlFor={`${id}-text`} className="sr-only">{label}</label>
      {attach && <DraftList drafts={files.drafts} onRemove={files.remove} />}
      {/* One row, like a phone's messages (D-234): the box, and Send beside it. */}
      <div className="ib-composer-row">
      {attach && <AttachButton onFiles={files.add} disabled={busy} />}
      <div className="ib-composer-field">
        <textarea
          ref={box}
          id={`${id}-text`}
          value={text}
          rows={1}
          placeholder={placeholder}
          aria-describedby={`${id}-hint${problem === null ? '' : ` ${id}-problem`}`}
          aria-autocomplete="list"
          aria-controls={listOpen ? `${id}-people` : undefined}
          aria-activedescendant={listOpen ? `${id}-person-${String(active)}` : undefined}
          aria-invalid={over || problem !== null || undefined}
          className="ui-field ib-textarea"
          data-message-input
          onChange={(event) => { setText(event.target.value); look(event.target.value, event.target.selectionStart); setProblem(null); }}
          onClick={(event) => { look(text, event.currentTarget.selectionStart); }}
          // A picture pasted in is attached (D-234), as in other messengers.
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
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && !coarse()) { event.preventDefault(); void submit(); return; }
            if (event.key === 'Escape' && onCancel !== undefined) { event.preventDefault(); event.stopPropagation(); onCancel(); }
          }}
        />
        {listOpen && (
          <ul id={`${id}-people`} role="listbox" aria-label="People who can read this" data-mention-picker className="ui-menu ib-picker">
            {matches.map((person, i) => (
              <li
                key={person.id}
                id={`${id}-person-${String(i)}`}
                role="option"
                aria-selected={i === active}
                data-mention-option={person.email}
                onPointerDown={(event) => { event.preventDefault(); pick(person); }}
                className={`ui-menu-item ib-picker-option ${i === active ? 'is-active' : ''}`}
              >
                <span className="ib-picker-name">{labelOf(person)}</span>
                {person.name !== '' && <span className="ib-picker-email">{person.email}</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
        <div className="ib-composer-actions">
          {onCancel !== undefined && <button type="button" onClick={onCancel} className="ui-btn ui-btn--secondary ui-btn--sm ib-btn">Cancel</button>}
          {submitLabel === 'Send' ? (
            <button type="submit" disabled={busy || files.busy || (text.trim() === '' && files.ids.length === 0)} className="ib-send" aria-label={busy ? 'Sending…' : 'Send'} title="Send" data-send-message>
              <svg aria-hidden width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 19V5M5.5 11.5 12 5l6.5 6.5" />
              </svg>
            </button>
          ) : (
            <button type="submit" disabled={busy || text.trim() === ''} className="ui-btn ui-btn--primary ui-btn--sm ib-btn" data-send-message>
              {busy ? 'Saving…' : submitLabel}
            </button>
          )}
        </div>
      </div>
      {/* Said to screen readers with the box; on screen only the count, once a message is long. */}
      <p id={`${id}-hint`} className="ib-hint tabular">
        <span className="sr-only">{listOpen
          ? `${String(matches.length)} ${matches.length === 1 ? 'person matches' : 'people match'}. Use the arrow keys and Enter to choose.`
          : 'Plain text. Enter sends, Shift+Enter adds a line. Type @ to mention someone.'}</span>
        <span className={over ? 'ib-over' : near ? 'ib-near' : 'sr-only'} data-message-count>
          {length.toLocaleString('en-GB')} / {MESSAGE_MAX.toLocaleString('en-GB')}
        </span>
      </p>
      {problem !== null && <p id={`${id}-problem`} role="alert" className="ib-problem" data-message-problem>{problem}</p>}
    </form>
  );
}
