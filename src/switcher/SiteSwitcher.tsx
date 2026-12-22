import { useMemo, useRef, useState } from 'react';
import { useAccount } from '@/account/account';
import { designHref, teamDesignHref } from '@/home/designs';
import { BRAND } from '@/brand';
import { openInbox } from '@/messages/inboxWindowState';
import { isAppleTouch } from '@/ui/shell/platform';
import { switcherActions } from './actions';
import { SwitcherHost } from './SwitcherHost';

/**
 * The quick switcher on the site's pages (D-222): Home, and beside the
 * account button on every signed-in page. The site never loads the editor,
 * so a design opens in the studio by its address (D-214's deep links), and
 * the studio reopens it there. A design file is read here, where the press
 * was, as Home's own Open design file… reads it (D-216).
 */
export function SiteSwitcher(): React.JSX.Element {
  const account = useAccount().account;
  const picker = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const path = typeof location === 'undefined' ? '' : location.pathname;

  const actions = useMemo(() => switcherActions({
    newImage: () => { location.assign('/studio?new=image'); },
    newVideo: () => { location.assign('/studio?new=video'); },
    openFile: () => { picker.current?.click(); },
    allDesigns: path === '/designs' ? undefined : () => { location.assign('/designs'); },
    home: path === '/home' ? undefined : () => { location.assign('/home'); },
    // The Inbox is a team's (D-206): in its window where the page has one, else its page.
    inbox: account?.plan === 'team' && path !== '/inbox' ? () => { if (!openInbox()) location.assign('/inbox'); } : undefined,
  }), [account?.plan, path]);

  return (
    <>
      <SwitcherHost
        actions={actions}
        openDesign={(design) => { location.assign(designHref(design.id)); return new Promise<string | null>(() => undefined); }}
        openShared={(design) => { location.assign(teamDesignHref(design.ownerId, design.projectId)); return new Promise<string | null>(() => undefined); }}
      />
      <input
        ref={picker}
        type="file"
        hidden
        // iPhones and iPads grey out a file whose extension they do not know, so every file can be picked there; the reader refuses anything else.
        accept={isAppleTouch() ? undefined : `${BRAND.projectFile.acceptedExtensions.join(',')},application/zip`}
        aria-label="Open design file"
        data-switcher-file-input
        onChange={(event) => {
          const chosen = event.target.files?.[0];
          event.target.value = '';
          if (chosen === undefined) return;
          setProblem(null);
          // The reader loads with the file, not with every page of the site.
          void import('@/home/openDesignFile')
            .then(({ openDesignFile }) => openDesignFile(chosen))
            .then(({ id }) => { location.assign(designHref(id)); })
            .catch((error: unknown) => {
              console.error('Could not open the design file.', error);
              setProblem(error instanceof Error && error.message !== '' ? error.message.replace(/project file/g, 'design file') : 'Could not open that file.');
            });
        }}
      />
      {problem !== null && (
        <div role="alert" className="ui-toast fixed bottom-4 left-1/2 z-[57] max-w-[min(420px,calc(100%-32px))] -translate-x-1/2 px-4 py-3 text-[13px]" data-switcher-file-problem>
          {problem}
          <button type="button" className="ui-btn ui-btn--quiet ui-btn--sm ml-3" onClick={() => { setProblem(null); }}>Close</button>
        </div>
      )}
    </>
  );
}
