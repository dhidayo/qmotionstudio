/**
 * Home and the landing page, signed in (D-204, revised by D-213 and D-216).
 *
 * A signed-in visit to `/` now opens Home, `/home` (public/route-boot.js), so
 * the logo's link to `/` needs no mark any more: signed in it lands on Home,
 * signed out on the landing page. The logo clears any mark left in the tab,
 * so it always means Home for someone signed in.
 *
 * The mark is kept for one purpose: the site's links to the landing page's
 * sections (`/#how`, `/#designs` from the footer and the bar on other pages).
 * Someone signed in who follows one asked for the landing page, so the mark
 * lets route-boot.js show it rather than Home. It lasts for the tab and is
 * cleared when Home or the studio opens.
 */

export const HOME_MARK = 'ms.home';

/** A link to one of the landing page's sections was followed: show the landing page, even signed in. */
export function markHomeWanted(): void {
  try {
    sessionStorage.setItem(HOME_MARK, '1');
  } catch {
    // Storage refused (a private window in some browsers): a signed-in person then lands on Home.
  }
}

function clearHomeMark(): void {
  try {
    sessionStorage.removeItem(HOME_MARK);
  } catch {
    // Nothing to clear where storage is refused.
  }
}

/**
 * For the logo's link to `/`: signed in, route-boot.js sends it on to Home;
 * signed out, it is the landing page. Any landing-page mark goes first, by
 * click or keyboard, so the logo never lands on the landing page by accident.
 */
export function homeLinkProps(leave?: (url: string) => void): {
  readonly href: '/';
  readonly onClick: (event: React.MouseEvent<HTMLAnchorElement>) => void;
  readonly onAuxClick: () => void;
} {
  return {
    href: '/',
    onAuxClick: clearHomeMark,
    onClick: (event) => {
      clearHomeMark();
      if (leave === undefined || event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
      event.preventDefault();
      leave('/');
    },
  };
}
