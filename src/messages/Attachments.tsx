import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import {
  ATTACHMENTS_API, ATTACHMENTS_MAX, ATTACHMENT_ACCEPT, attachmentKind, attachmentProblem, attachmentUrl, cleanFileName, fileSize,
  type Attachment, type AttachmentKind,
} from './attachmentRules';
import { IN_DESIGN_ADDED, IN_DESIGN_FAILED, IN_DESIGN_LABEL, attachmentFile, useInDesign, type InDesign } from './inDesign';
import { ADD_TO_DESIGN_LABEL } from './addToDesign';
import './attachments.css';

// Only fetched when pressed: it reads the person's designs, which the Inbox otherwise never needs.
const AddToDesignDialog = lazy(() => import('./AddToDesignDialog'));

/**
 * Files on messages and comments (D-234): sending one up, the row of files
 * waiting under the box, and the files on a sent message or comment.
 *
 * Pictures show as pictures, clips play in place, sounds play in place; each
 * has Save, so it can be added to a design from the person's own files. In
 * the studio, a file the open design can take also has Use in design (D-237);
 * elsewhere (the Inbox page, the Inbox over Home) it has Add to a design,
 * which opens one of the person's designs and adds it there (D-244).
 */

export type Upload = { readonly ok: true; readonly attachment: Attachment } | { readonly ok: false; readonly message: string };

/** Sends one file up; it is kept for a day until a message or comment carries it. */
export async function uploadAttachment(file: File): Promise<Upload> {
  const problem = attachmentProblem(file);
  if (problem !== null) return { ok: false, message: problem };
  if (typeof navigator !== 'undefined' && !navigator.onLine) return { ok: false, message: 'You seem to be offline. Attach it again when you are back online.' };
  try {
    const response = await fetch(`${ATTACHMENTS_API}?name=${encodeURIComponent(cleanFileName(file.name))}`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': file.type, Accept: 'application/json' },
      body: file,
    });
    const body = await response.json().catch(() => ({})) as { attachment?: Attachment; message?: string };
    if (response.ok && body.attachment !== undefined) return { ok: true, attachment: body.attachment };
    return { ok: false, message: body.message ?? `Could not attach “${cleanFileName(file.name)}”. Try again.` };
  } catch {
    return { ok: false, message: `Could not reach the server to attach “${cleanFileName(file.name)}”. Try again in a moment.` };
  }
}

/** A file chosen for the next message or comment: sending up, ready, or not sent with the reason. */
export type Draft = {
  readonly key: string;
  readonly name: string;
  readonly preview: string | null;
  readonly state: 'sending' | 'ready' | 'failed';
  readonly attachment?: Attachment;
  readonly problem?: string;
};

/**
 * The files chosen for the next message or comment. `ids` are those ready to
 * go; `busy` is true while any is still being sent up.
 */
export function useDrafts(): {
  readonly drafts: readonly Draft[];
  readonly add: (files: readonly File[]) => void;
  readonly remove: (key: string) => void;
  readonly clear: () => void;
  /** Puts back drafts taken away by `clear` (a message the server did not take). */
  readonly restore: (drafts: readonly Draft[]) => void;
  readonly ids: readonly string[];
  /** The files ready to go, to show on a message or comment while it is sending. */
  readonly ready: readonly Attachment[];
  readonly busy: boolean;
} {
  const [drafts, setDrafts] = useState<readonly Draft[]>([]);
  const previews = useRef(new Set<string>());
  // Pictures' previews are let go once they are no longer shown.
  useEffect(() => () => { for (const url of previews.current) URL.revokeObjectURL(url); }, []);

  const add = (files: readonly File[]): void => {
    const room = ATTACHMENTS_MAX - drafts.filter((d) => d.state !== 'failed').length;
    files.slice(0, Math.max(0, room)).forEach((file, i) => {
      const key = `${String(Date.now())}-${String(i)}-${file.name}`;
      const preview = attachmentKind(file.type) === 'image' ? URL.createObjectURL(file) : null;
      if (preview !== null) previews.current.add(preview);
      setDrafts((now) => [...now, { key, name: cleanFileName(file.name), preview, state: 'sending' }]);
      void uploadAttachment(file).then((result) => {
        setDrafts((now) => now.map((d) => (d.key !== key ? d : result.ok
          ? { ...d, state: 'ready', attachment: result.attachment }
          : { ...d, state: 'failed', problem: result.message })));
      });
    });
    if (files.length > room) {
      setDrafts((now) => [...now, { key: `too-many-${String(Date.now())}`, name: '', preview: null, state: 'failed', problem: `Attach up to ${String(ATTACHMENTS_MAX)} files at a time.` }]);
    }
  };
  const remove = (key: string): void => { setDrafts((now) => now.filter((d) => d.key !== key)); };
  const clear = (): void => { setDrafts([]); };
  const restore = (back: readonly Draft[]): void => { setDrafts((now) => (now.length === 0 ? back : now)); };
  const ready = drafts.flatMap((d) => (d.state === 'ready' && d.attachment !== undefined ? [d.attachment] : []));
  return {
    drafts,
    add,
    remove,
    clear,
    restore,
    ready,
    ids: ready.map((a) => a.id),
    busy: drafts.some((d) => d.state === 'sending'),
  };
}

function PaperclipGlyph(): React.JSX.Element {
  return (
    <svg aria-hidden width={20} height={20} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round">
      <path d="m20.5 11.5-8.3 8.3a5.2 5.2 0 0 1-7.4-7.4l8.6-8.6a3.5 3.5 0 0 1 4.9 4.9l-8.6 8.6a1.7 1.7 0 0 1-2.5-2.5l7.9-7.9" />
    </svg>
  );
}

/** The button that chooses files, beside the box. */
export function AttachButton({ onFiles, disabled, label = 'Attach a picture, video or sound' }: {
  readonly onFiles: (files: readonly File[]) => void;
  readonly disabled?: boolean;
  readonly label?: string;
}): React.JSX.Element {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" className="ib-attach" aria-label={label} title={label} disabled={disabled} onClick={() => { input.current?.click(); }} data-attach-button>
        <PaperclipGlyph />
      </button>
      <input
        ref={input}
        type="file"
        accept={ATTACHMENT_ACCEPT}
        multiple
        hidden
        data-attach-input
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          event.target.value = '';
          if (files.length > 0) onFiles(files);
        }}
      />
    </>
  );
}

/** The files waiting to go with the next message or comment. */
export function DraftList({ drafts, onRemove }: { readonly drafts: readonly Draft[]; readonly onRemove: (key: string) => void }): React.JSX.Element | null {
  if (drafts.length === 0) return null;
  return (
    <ul className="ib-drafts" aria-label="Files to send" data-attach-drafts>
      {drafts.map((d) => (
        <li key={d.key} className={`ib-draft is-${d.state}`} data-attach-draft={d.state}>
          {d.preview !== null ? <img src={d.preview} alt="" className="ib-draft-thumb" /> : <span className="ib-draft-thumb ib-draft-file" aria-hidden><PaperclipGlyph /></span>}
          <span className="ib-draft-words">
            {d.name !== '' && <span className="ib-draft-name">{d.name}</span>}
            <span className="ib-draft-state" role={d.state === 'failed' ? 'alert' : undefined}>
              {d.state === 'sending' ? 'Attaching…' : d.state === 'failed' ? d.problem : d.attachment !== undefined ? fileSize(d.attachment.bytes) : ''}
            </span>
          </span>
          <button type="button" className="ib-draft-remove" aria-label={d.name === '' ? 'Dismiss' : `Remove ${d.name}`} onClick={() => { onRemove(d.key); }}>✕</button>
        </li>
      ))}
    </ul>
  );
}

type UseState = 'idle' | 'busy' | 'added' | 'failed';

/** "Use in design" on one file (D-237): read with the person's session, then added as if from the device. */
function UseInDesign({ attachment, kind, inDesign }: {
  readonly attachment: Attachment;
  readonly kind: AttachmentKind;
  readonly inDesign: InDesign;
}): React.JSX.Element {
  const [state, setState] = useState<UseState>('idle');
  const use = async (): Promise<void> => {
    setState('busy');
    const file = await attachmentFile(attachment);
    const added = file !== null && await inDesign.add(file, kind);
    setState(added ? 'added' : 'failed');
  };
  return (
    <>
      <button
        type="button"
        className="ib-file-use"
        disabled={state === 'busy'}
        aria-busy={state === 'busy'}
        aria-label={`${IN_DESIGN_LABEL}: ${attachment.name}`}
        onClick={() => { void use(); }}
        data-attachment-use
      >
        {state === 'busy' ? 'Adding…' : IN_DESIGN_LABEL}
      </button>
      <span className="ib-file-status" role="status" data-attachment-use-status={state}>
        {state === 'added' ? IN_DESIGN_ADDED : state === 'failed' ? IN_DESIGN_FAILED : ''}
      </span>
    </>
  );
}

/** "Add to a design" on one file (D-244), where no design is open. */
function AddToDesign({ attachment, kind }: { readonly attachment: Attachment; readonly kind: AttachmentKind }): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        ref={button}
        type="button"
        className="ib-file-use"
        aria-haspopup="dialog"
        aria-label={`${ADD_TO_DESIGN_LABEL}: ${attachment.name}`}
        onClick={() => { setOpen(true); }}
        data-attachment-add
      >
        {ADD_TO_DESIGN_LABEL}
      </button>
      {open && (
        <Suspense fallback={null}>
          <AddToDesignDialog attachment={attachment} kind={kind} onClose={() => { setOpen(false); button.current?.focus(); }} />
        </Suspense>
      )}
    </>
  );
}

/** The files on a sent message or comment. */
export function AttachmentList({ attachments }: { readonly attachments: readonly Attachment[] | undefined }): React.JSX.Element | null {
  // The studio's open design, if there is one: only there can a file be used in it (D-237).
  const inDesign = useInDesign();
  if (attachments === undefined || attachments.length === 0) return null;
  return (
    <ul className="ib-files" data-attachments>
      {attachments.map((a) => {
        const kind = attachmentKind(a.type);
        return (
          <li key={a.id} className={`ib-file ib-file--${kind ?? 'other'}`} data-attachment={a.id}>
            {kind === 'image' && (
              <a href={attachmentUrl(a.id)} target="_blank" rel="noopener" className="ib-file-picture">
                <img src={attachmentUrl(a.id)} alt={a.name} loading="lazy" decoding="async" />
              </a>
            )}
            {kind === 'video' && <video src={attachmentUrl(a.id)} controls preload="metadata" playsInline aria-label={a.name} />}
            {kind === 'audio' && <audio src={attachmentUrl(a.id)} controls preload="none" aria-label={a.name} />}
            <span className="ib-file-meta">
              <span className="ib-file-name">{a.name}</span>
              <span>{fileSize(a.bytes)}</span>
              <a href={attachmentUrl(a.id, true)} download={a.name} className="ib-file-save" aria-label={`Save ${a.name}`} data-attachment-save>Save</a>
              {inDesign !== null && kind !== null && inDesign.accepts(kind) && <UseInDesign attachment={a} kind={kind} inDesign={inDesign} />}
              {inDesign === null && kind !== null && <AddToDesign attachment={a} kind={kind} />}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
