/**
 * Signing in, on this device (D-175).
 *
 * "If logged in, redirect to the designer view until signed out to come back
 * to landing page." There are no accounts yet (BUILD-SPEC §12), so being
 * signed in means this browser remembers that its person chose to sign in.
 * Sign out clears it, and the projects stay on the device either way.
 * `public/route-boot.js` reads the same key before the page draws, which is
 * what sends a signed-in visit to `/` straight on to `/studio`.
 *
 * Nobody has to (D-177): "You will allow users to go to the Studio and only
 * let signed out users to sign-in when exporting. That way, users do not need
 * to login before they do anything on the app." Open Studio and `/studio`
 * open the studio signed out; signing in is the landing page's Sign in, the
 * account menu's, and the export of something Pro (src/entitlements/proContent.ts).
 *
 * Stored as a small record rather than a bare flag so a real account can
 * take its place later — `kind: 'account'` with whatever it needs — without
 * a second key or a migration of the first.
 */

export const SESSION_KEY = 'ms.session';

/**
 * The tab's own mark that the studio has opened in it (D-168's Welcome back,
 * src/ui/persist/welcomeBack.ts). Going in from the landing page is coming
 * back, so it is cleared then; a reload of the studio is not, and keeps it.
 */
export const TAB_KEY = 'ms.tab';

export type Session = { readonly kind: 'device'; readonly since: number };

export function readSession(): Session | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (raw === null) return null;
    const parsed = JSON.parse(raw) as Partial<Session> | null;
    return { kind: 'device', since: typeof parsed?.since === 'number' ? parsed.since : 0 };
  } catch {
    return null;
  }
}

export function isSignedIn(): boolean {
  try {
    return localStorage.getItem(SESSION_KEY) !== null;
  } catch {
    return false;
  }
}

/** Signing in on this device, for now: kept, so a visit to `/` opens the studio. */
export function signIn(): void {
  try {
    if (localStorage.getItem(SESSION_KEY) === null) {
      localStorage.setItem(SESSION_KEY, JSON.stringify({ kind: 'device', since: Date.now() } satisfies Session));
    }
  } catch {
    // Storage refused (a private window): it goes on as signed in, and the next visit is a first one.
  }
}

/**
 * Every Sign in in the app goes through here (D-177): the landing page's,
 * the account menu's and the export's. Today it signs in on this device at
 * once; a real account flow takes its place here, and only here, resolving
 * false when the person does not finish signing in.
 */
export function requestSignIn(): Promise<boolean> {
  signIn();
  // Done, even where storage refused it: a private window still exports.
  return Promise.resolve(true);
}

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

/** Sign out: the device forgets the session; the designs stay where they are. */
export function signOut(): void {
  try {
    localStorage.removeItem(SESSION_KEY);
  } catch {
    // Nothing stored, nothing to clear.
  }
}

export type Route = 'landing' | 'studio' | 'legal';

/** What `route-boot.js` decided for this page; the editor where it did not run (a test harness). */
export function currentRoute(): Route {
  const route = document.documentElement.dataset['route'];
  return route === 'landing' || route === 'legal' ? route : 'studio';
}
