/**
 * The page's route, and the tab's own mark (D-175).
 *
 * Signing in was here, "on this device" (D-175, D-177): a record in this
 * browser's storage standing in for an account. Real accounts replaced it
 * (D-187, `src/account/`): the server holds the session, and the old record,
 * `ms.session`, is removed by `public/route-boot.js` as each page opens.
 * Every Sign in now goes through `requestSignIn` in `src/account/signIn.ts`.
 */

/**
 * The tab's own mark that the studio has opened in it (D-168's Welcome back,
 * src/ui/persist/welcomeBack.ts). Going in from the landing page is coming
 * back, so it is cleared then; a reload of the studio is not, and keeps it.
 */
export const TAB_KEY = 'ms.tab';

/**
 * Going in from the landing page is opening the studio afresh, for Welcome
 * back (D-168), whether or not it signs in; a reload of the studio is not,
 * and keeps the tab's mark.
 */
export function enteringAfresh(): void {
  try {
    sessionStorage.removeItem(TAB_KEY);
  } catch {
    // Without it, Welcome back asks anyway (welcomeBack.ts).
  }
}

export type Route = 'landing' | 'studio' | 'legal';

/** What `route-boot.js` decided for this page; the editor where it did not run (a test harness). */
export function currentRoute(): Route {
  const route = document.documentElement.dataset['route'];
  return route === 'landing' || route === 'legal' ? route : 'studio';
}
