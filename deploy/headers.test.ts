import { describe, expect, it } from 'vitest';
import { CACHE_RULES, apacheHtaccess, cloudflareHeaders, headersFor } from './headers';

/**
 * Never yesterday's version (D-205): the page, the service worker and the
 * web manifest are always checked with the server, on every host; the
 * hashed files under /assets are kept for a year. A device kept an old
 * version for weeks when any of the first three was cached.
 */

const ALWAYS_CHECKED = ['/index.html', '/sw.js', '/manifest.webmanifest'];

/** The Cache-Control a `_headers` file gives one exact path or splat. */
function cloudflareRule(file: string, pattern: string): string | null {
  const lines = file.split('\n');
  const at = lines.indexOf(pattern);
  if (at < 0) return null;
  for (const line of lines.slice(at + 1)) {
    if (line === '') return null;
    const match = /^\s+Cache-Control: (.+)$/.exec(line);
    if (match) return match[1] ?? null;
  }
  return null;
}

describe('cache rules', () => {
  it('always checks the page, the worker and the manifest, and keeps hashed files for a year', () => {
    for (const path of ALWAYS_CHECKED) expect(CACHE_RULES.find((r) => r.pattern === path)?.value).toBe('no-cache');
    expect(CACHE_RULES.find((r) => r.pattern === '/assets/*')?.value).toBe('public, max-age=31536000, immutable');
  });

  it('says so in _headers, for the live site (Pages) and the Worker\'s asset layer alike', () => {
    const file = cloudflareHeaders();
    for (const path of ALWAYS_CHECKED) expect(cloudflareRule(file, path)).toBe('no-cache');
    expect(cloudflareRule(file, '/assets/*')).toBe('public, max-age=31536000, immutable');
    // Every address that is the page itself.
    for (const page of ['/', '/studio', '/studio/*', '/pricing', '/team', '/team/people', '/account', '/admin', '/privacy']) {
      expect(cloudflareRule(file, page)).toBe('no-cache');
    }
  });

  it('says so to Apache', () => {
    const file = apacheHtaccess();
    for (const path of ALWAYS_CHECKED) {
      const name = path.slice(1).replace(/\./g, '\\.');
      expect(file).toContain(`<FilesMatch "^${name}$">\n    Header set Cache-Control "no-cache"`);
    }
  });

  it('is what vite preview sends', () => {
    for (const path of [...ALWAYS_CHECKED, '/', '/studio', '/studio/anything', '/team/people', '/account']) {
      expect(headersFor(path)['Cache-Control']).toBe('no-cache');
    }
    expect(headersFor('/assets/index-abc123.js')['Cache-Control']).toBe('public, max-age=31536000, immutable');
  });
});
