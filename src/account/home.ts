/**
 * The home page on purpose (D-204).
 *
 * A signed-in visit to `/` goes straight on to the studio (D-175,
 * `public/route-boot.js`), which is what a bookmark or a typed address wants.
 * The logo and the account menu's Home are different: the person asked for
 * the home page. They leave this tab-only mark first, and route-boot.js then
 * shows the home page, still signed in, with the profile in its header. The
 * mark lasts for the tab and is cleared when the studio opens at `/studio`.
 */

export const HOME_MARK = 'ms.home';

export function markHomeWanted(): void {
  try {
    sessionStorage.setItem(HOME_MARK, '1');
  } catch {
    // Storage refused (a private window in some browsers): a signed-in person then lands in the studio, as before.
  }
}

/**
 * For a link to `/`: the mark goes down before the browser follows it, by
 * click or keyboard, so a new tab opened with the middle button gets it too
 * where the browser copies the tab's storage.
 */
export function homeLinkProps(leave?: (url: string) => void): {
  readonly href: '/';
  readonly onClick: (event: React.MouseEvent<HTMLAnchorElement>) => void;
  readonly onAuxClick: () => void;
} {
  return {
    href: '/',
    onAuxClick: markHomeWanted,
    onClick: (event) => {
      markHomeWanted();
      if (leave === undefined || event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
      event.preventDefault();
      leave('/');
    },
  };
}
