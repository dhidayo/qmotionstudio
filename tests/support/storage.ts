/**
 * What the suite stores before each test (D-149): the quick start marked as
 * seen, and the device set up for everything, so the library is the one every
 * older test was written against and no first-visit question appears. The
 * timeline is stored as open (D-153), so no test depends on the window being
 * tall enough for it to start that way. And signed in on this device (D-175),
 * so `/` opens the studio as it always did, and an export never stops to ask
 * (D-177): most tests are about the studio, not about signing in. The
 * landing page's own tests start with nothing, and the studio's signed-out
 * cases from `SIGNED_OUT_STORAGE`.
 */

export type StoredEntry = { readonly name: string; readonly value: string };

/** Signed in on this device (src/entry/session.ts), as Sign in leaves it. */
export const SIGNED_IN: StoredEntry = { name: 'ms.session', value: '{"kind":"device","since":0}' };

export const SEEDED_STORAGE: readonly StoredEntry[] = [
  SIGNED_IN,
  { name: 'ms.quickstart', value: 'done' },
  { name: 'ms.workspace', value: 'both' },
  { name: 'ms.timeline', value: 'open' },
];

/**
 * The same studio, signed out (D-177): how anyone who pressed Open Studio
 * finds it, since that no longer signs in.
 */
export const SIGNED_OUT_STORAGE: readonly StoredEntry[] = SEEDED_STORAGE.filter((entry) => entry.name !== SIGNED_IN.name);

export function seededState(
  entries: readonly StoredEntry[],
  origin: string,
): { cookies: []; origins: { origin: string; localStorage: StoredEntry[] }[] } {
  return { cookies: [], origins: [{ origin, localStorage: [...entries] }] };
}
