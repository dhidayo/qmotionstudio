import { useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { Account } from '@/account/account';
import { useDialogFocus } from '@/ui/shell/useDialogFocus';
import { Inbox, type Place } from './Inbox';

/**
 * The Inbox in a window over the studio or Home (D-218), as Comments opens
 * beside the design: about three quarters of the screen on a computer, the
 * whole screen on a phone. It closes with ✕, Escape or a press outside it, and
 * gives focus back to Messages. "Open as a page" keeps `/inbox` for anyone who
 * wants it in a tab of its own.
 *
 * A link in it that goes somewhere else (a shared design, the team plan) goes
 * through `leave`, so the studio saves the open design first.
 */
export default function InboxWindow({ account, start, leave, onClose }: {
  readonly account: Account;
  readonly start: Place;
  readonly leave?: ((url: string) => void) | undefined;
  readonly onClose: () => void;
}): React.JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useDialogFocus(box, { onEscape: onClose });

  // After the Inbox's own handlers, so a conversation it opens in place is left alone.
  const follow = (event: React.MouseEvent<HTMLDivElement>): void => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
    const link = (event.target as Element).closest<HTMLAnchorElement>('a[href]');
    if (link === null || link.target === '_blank') return;
    const url = new URL(link.href, location.href);
    if (url.origin !== location.origin) return;
    if (leave === undefined) { onClose(); return; }
    event.preventDefault();
    onClose();
    leave(`${url.pathname}${url.search}${url.hash}`);
  };

  return createPortal(
    <div
      className="scrim fixed inset-0 z-[55] flex items-center justify-center"
      data-inbox-window-scrim
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-inbox-window
        onClick={follow}
        className="glass ui-dialog ib-window flex flex-col text-ink"
      >
        <div className="ib-window-head">
          <h2 id={titleId} className="ib-window-title">Inbox</h2>
          <a href="/inbox" className="ib-window-page" data-inbox-window-page>Open as a page</a>
          <button type="button" className="ui-iconbtn ib-window-close" aria-label="Close Inbox" title="Close (Esc)" onClick={onClose} data-inbox-window-close>
            <svg aria-hidden width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round">
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        </div>
        <div className="lp ib-window-body">
          <Inbox account={account} inWindow={{ start }} />
        </div>
      </div>
    </div>,
    document.body,
  );
}
