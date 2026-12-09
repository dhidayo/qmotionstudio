import { useId, useRef, type ReactNode } from 'react';
import { useDialogFocus } from '@/ui/shell/useDialogFocus';

/**
 * The console's own small pieces (D-189), drawn with the studio's classes:
 * a modal window, a status line, and a page heading that takes focus when a
 * section opens, so a screen reader hears where it is.
 */

/**
 * A modal window with a form in it (Suspend, Delete): focus goes in, Tab
 * stays in, Escape and Cancel close it, and focus goes back where it was
 * (`useDialogFocus`, D-169). Labelled by its title, described by its text.
 */
export function AdminDialog({ title, description, children, onClose, testId }: {
  readonly title: string;
  readonly description: ReactNode;
  readonly children: ReactNode;
  readonly onClose: () => void;
  readonly testId?: string;
}): React.JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const bodyId = useId();
  useDialogFocus(box, { onEscape: onClose });
  return (
    <div
      className="scrim fixed inset-0 z-[60] flex items-end justify-center p-0 sm:items-center sm:p-4"
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        data-admin-dialog={testId}
        className="glass ui-dialog adm max-h-[92vh] w-full max-w-[480px] overflow-y-auto rounded-t-2xl p-5 text-ink sm:rounded-2xl sm:p-6"
        style={{ minHeight: 0 }}
      >
        <h2 id={titleId} className="ui-dialog-title text-[18px]">{title}</h2>
        <div id={bodyId} className="mt-1.5 text-[14px] text-ink-muted">{description}</div>
        <div className="mt-4">{children}</div>
      </div>
    </div>
  );
}

export type Tone = 'good' | 'bad' | 'plain';

/** A line that says what just happened, read out politely. */
export function Status({ text, tone = 'plain', testId }: { readonly text: string | null; readonly tone?: Tone | undefined; readonly testId?: string }): React.JSX.Element {
  return (
    <p className="adm-status" role="status" data-tone={tone} data-admin-status={testId}>
      {text}
    </p>
  );
}

/** The section's heading, focused when the section opens (`tabIndex -1`). */
export function PageTitle({ children, lede }: { readonly children: ReactNode; readonly lede?: ReactNode }): React.JSX.Element {
  return (
    <>
      <h1 className="adm-h1" tabIndex={-1} data-admin-title>{children}</h1>
      {lede !== undefined && <p className="adm-lede">{lede}</p>}
    </>
  );
}

/** "Loading…", where a section waits for the server. */
export function Loading(): React.JSX.Element {
  return <p className="adm-note" role="status">Loading…</p>;
}

export function Problem({ text }: { readonly text: string }): React.JSX.Element {
  return <p className="adm-error" role="alert">{text}</p>;
}
