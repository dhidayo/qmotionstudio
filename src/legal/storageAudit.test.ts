import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contentSecurityPolicy } from '../../deploy/securityHeaders';
import { STORED_COOKIES, STORED_KEYS, THIRD_PARTIES } from './content/cookies';

/**
 * The cookie and storage policy lists everything the site keeps in the
 * browser (D-194), accounts included (D-187). This fails when code starts
 * storing a key the policy does not list, or the page loads code from a
 * company the policy does not name, so the policy and the code cannot drift
 * apart: add the key to STORED_KEYS (src/legal/content/cookies.tsx) with its
 * purpose, and decide whether it is strictly necessary (DECISIONS.md D-194).
 * Anything that is not needs consent first, and there is no consent to ask
 * for yet, so every entry must be strictly necessary.
 *
 * The cookies are the server's (Better Auth, D-187); `server/cookies.test.ts`
 * checks every one it sets is listed.
 */

/**
 * Keys only ever removed, never written: a clean-up of an old setting.
 * `ms.session` was signing in on this device (D-175), which real accounts
 * replaced (D-187); `public/route-boot.js` removes it as each page opens.
 */
const RETIRED = new Set(['ms.library.groupBy', 'ms.session']);

/**
 * Development builds only: an account to be signed in as without a server
 * (src/account/account.ts), and the browser tests' plain openers
 * (src/state/plainOpeners.ts, D-234). The code that reads them is removed from
 * a production build, so the live site never keeps them.
 */
const DEV_ONLY = new Set(['ms.devAccount', 'ms.opener']);

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.(ts|tsx|js)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

describe('the storage the policy lists (D-194)', () => {
  it('lists every key the code keeps in local or session storage', () => {
    const root = new URL('../../', import.meta.url).pathname;
    const sources = [...files(join(root, 'src')), ...files(join(root, 'public')).filter((f) => f.endsWith('.js'))];
    const used = new Set<string>();
    for (const file of sources) {
      if (file.includes('/legal/')) continue;
      for (const match of readFileSync(file, 'utf8').matchAll(/['"`]((?:ms|adm)\.[a-zA-Z.]+)['"`]/g)) used.add(match[1] ?? '');
    }
    const listed = new Set(STORED_KEYS.flatMap((item) => item.key.split(', ')));
    const missing = [...used].filter((key) => !RETIRED.has(key) && !DEV_ONLY.has(key) && !listed.has(key)
      // `ms.library.folded.<group>`: one key per folded group, listed as ms.library.folded.
      && !key.startsWith('ms.library.folded.'));
    expect(used.size).toBeGreaterThan(10);
    expect(missing).toEqual([]);
  });

  it('keeps the development account out of the live site', () => {
    const source = readFileSync(new URL('../account/account.ts', import.meta.url), 'utf8');
    expect(source).toContain('if (!import.meta.env.DEV) return null;');
    const openers = readFileSync(new URL('../state/plainOpeners.ts', import.meta.url), 'utf8');
    expect(openers).toContain('if (!import.meta.env.DEV) return false;');
  });

  it('lists nothing that is not strictly necessary, so nothing needs consent', () => {
    for (const item of [...STORED_KEYS, ...STORED_COOKIES, ...THIRD_PARTIES]) expect(item.necessary).toBe(true);
    expect(STORED_KEYS.some((item) => item.key === 'ms.session')).toBe(false);
  });

  it('sets no cookies from the page itself: only the server sets the sign-in cookies', () => {
    const root = new URL('../../', import.meta.url).pathname;
    const setters = files(join(root, 'src')).filter((file) => readFileSync(file, 'utf8').includes('document.cookie'));
    expect(setters).toEqual([]);
    const auth = readFileSync(join(root, 'server/auth.ts'), 'utf8');
    const prefix = /cookiePrefix: '([^']+)'/.exec(auth)?.[1];
    expect(prefix).toBe('qms');
    for (const cookie of STORED_COOKIES) expect(cookie.name.startsWith(`${prefix ?? ''}.`), cookie.name).toBe(true);
  });

  it('names every other company the page may load code from (the security policy)', () => {
    const policy = contentSecurityPolicy('sha256-x');
    const origins = new Set([...policy.matchAll(/https:\/\/[a-z0-9.-]+/g)].map((m) => m[0]));
    expect([...origins].sort()).toEqual(THIRD_PARTIES.map((item) => item.origin).sort());
  });
});
