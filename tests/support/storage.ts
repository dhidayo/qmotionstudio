/**
 * What the suite stores before each test (D-149): the quick start marked as
 * seen, and the device set up for everything, so the library is the one every
 * older test was written against and no first-visit question appears. The
 * timeline is stored as open (D-153), so no test depends on the window being
 * tall enough for it to start that way. And signed in (D-187) as a development
 * account that needs no server, so `/` opens the studio as it always did, and
 * an export never stops to ask (D-177): most tests are about the studio, not
 * about signing in. The
 * landing page's own tests start with nothing, and the studio's signed-out
 * cases from `SIGNED_OUT_STORAGE`.
 */

export type StoredEntry = { readonly name: string; readonly value: string };

/** The mark a signed-in visit leaves (src/account/account.ts), read by route-boot.js. */
export const SIGNED_IN: StoredEntry = { name: 'ms.account', value: '1' };

/** A development build's account without a server (src/account/account.ts). */
export const DEV_ACCOUNT: StoredEntry = { name: 'ms.devAccount', value: '{"email":"tester@example.test","plan":"free"}' };

/**
 * Plain openers (D-234), development server only: the same starting design
 * every time, not one picked at random. tests/visual/opener.spec.ts leaves it
 * out to test the real first visit.
 */
export const PLAIN_OPENER: StoredEntry = { name: 'ms.opener', value: 'plain' };

export const SEEDED_STORAGE: readonly StoredEntry[] = [
  SIGNED_IN,
  DEV_ACCOUNT,
  { name: 'ms.quickstart', value: 'done' },
  { name: 'ms.workspace', value: 'both' },
  { name: 'ms.timeline', value: 'open' },
  PLAIN_OPENER,
];

/**
 * The same studio, signed out (D-177): how anyone who pressed Open Studio
 * finds it, since that no longer signs in.
 */
export const SIGNED_OUT_STORAGE: readonly StoredEntry[] = SEEDED_STORAGE.filter(
  (entry) => entry.name !== SIGNED_IN.name && entry.name !== DEV_ACCOUNT.name,
);

/**
 * A first visit with nothing stored but the plain openers, on whichever
 * server this run uses: `test.use({ storageState: firstVisit })`.
 */
export const firstVisit = async (
  { baseURL }: { baseURL: string | undefined },
  use: (state: ReturnType<typeof seededState>) => Promise<void>,
): Promise<void> => {
  await use(seededState([PLAIN_OPENER], baseURL ?? 'http://localhost:5173'));
};

export function seededState(
  entries: readonly StoredEntry[],
  origin: string,
): { cookies: []; origins: { origin: string; localStorage: StoredEntry[] }[] } {
  return { cookies: [], origins: [{ origin, localStorage: [...entries] }] };
}
