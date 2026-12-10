import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { STORED_KEYS } from './content/cookies';

/**
 * The cookie and storage policy lists everything the site keeps in the
 * browser (D-194). This fails when code starts storing a key the policy does
 * not list, so the policy and the code cannot drift apart: add the key to
 * STORED_KEYS (src/legal/content/cookies.tsx) with its purpose, and decide
 * whether it is strictly necessary (DECISIONS.md D-194).
 */

/** Keys only ever removed, never written: a clean-up of an old setting. */
const RETIRED = new Set(['ms.library.groupBy']);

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
      for (const match of readFileSync(file, 'utf8').matchAll(/['"`](ms\.[a-zA-Z.]+)['"`]/g)) used.add(match[1] ?? '');
    }
    const listed = new Set(STORED_KEYS.flatMap((item) => item.key.split(', ')));
    const missing = [...used].filter((key) => !RETIRED.has(key) && !listed.has(key)
      // `ms.library.folded.<group>`: one key per folded group, listed as ms.library.folded.
      && !key.startsWith('ms.library.folded.'));
    expect(used.size).toBeGreaterThan(10);
    expect(missing).toEqual([]);
  });

  it('keeps no cookies', () => {
    const root = new URL('../../', import.meta.url).pathname;
    const setters = files(join(root, 'src')).filter((file) => readFileSync(file, 'utf8').includes('document.cookie'));
    expect(setters).toEqual([]);
  });
});
