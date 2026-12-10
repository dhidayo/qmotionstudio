import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { SIGNED_IN_MARK as SESSION_KEY } from '../account/account';
import { PAGE_PATHS, cloudflareHeaders, cloudflareRedirects, apacheHtaccess, headersFor } from '../../deploy/headers';
import { LEGAL_PATHS } from '../../deploy/routes';

/**
 * `public/route-boot.js` decides, before anything draws, whether an address
 * is the landing page or the studio (D-175). A plain script, so it is run
 * here as the page runs it, with a pretend location, storage and history.
 */

const SOURCE = readFileSync(new URL('../../public/route-boot.js', import.meta.url), 'utf8');

type Run = { route: string | undefined; url: string; stored: Map<string, string> };

function run(url: string, stored: Record<string, string> = {}): Run {
  const parsed = new URL(url, 'https://example.test');
  const store = new Map(Object.entries(stored));
  let current = `${parsed.pathname}${parsed.search}${parsed.hash}`;
  const dataset: Record<string, string> = {};
  const fake = {
    location: { pathname: parsed.pathname, search: parsed.search, hash: parsed.hash },
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
      removeItem: (k: string) => { store.delete(k); },
    },
    history: { state: null, replaceState: (_s: unknown, _t: string, next: string) => { current = next; } },
    document: { documentElement: { dataset }, getElementById: () => null, head: { appendChild: () => undefined } },
    URLSearchParams,
    JSON,
    Date,
  };
  runInNewContext(SOURCE, fake);
  return { route: dataset['route'], url: current, stored: store };
}

/** The mark the app keeps once the server says this browser is signed in (D-187). */
const SIGNED_IN = { [SESSION_KEY]: '1' };

describe('the address decides the page (D-175)', () => {
  it('shows the landing page at / to someone not signed in', () => {
    expect(run('/')).toMatchObject({ route: 'landing', url: '/' });
  });

  it('sends a signed-in visit to / straight on to the studio', () => {
    expect(run('/', SIGNED_IN)).toMatchObject({ route: 'studio', url: '/studio' });
  });

  it('opens the studio at /studio without signing in (D-177), signed in or not', () => {
    const result = run('/studio');
    expect(result).toMatchObject({ route: 'studio', url: '/studio' });
    expect(result.stored.has(SESSION_KEY)).toBe(false);
    expect(run('/studio/').route).toBe('studio');
    expect(run('/studio', SIGNED_IN).route).toBe('studio');
  });

  it('shows the landing page at / to someone who opened the studio signed out (D-177)', () => {
    // They went in without signing in, so coming back to / is a visit from someone not signed in.
    const studio = run('/studio');
    expect(run('/', Object.fromEntries(studio.stored))).toMatchObject({ route: 'landing', url: '/' });
  });

  it('opens every deep link in the studio, at / or /studio, without signing in', () => {
    for (const query of ['?template=flow-polaroid-pass', '?aspect=1:1', '?frozen=1200', '?thumb=320', '?scene=demo', '?perf=1']) {
      const atRoot = run(`/${query}`);
      expect(atRoot.route, query).toBe('studio');
      expect(atRoot.url, query).toBe(`/studio${query}`);
      expect(atRoot.stored.has(SESSION_KEY), query).toBe(false);
      expect(run(`/studio${query}`).route, query).toBe('studio');
      expect(run(`/studio${query}`).stored.has(SESSION_KEY), query).toBe(false);
    }
  });

  it('knows every parameter the editor reads (src/dev/renderParams.ts)', () => {
    const editor = readFileSync(new URL('../dev/renderParams.ts', import.meta.url), 'utf8');
    const read = [...editor.matchAll(/params\.get\('([a-z]+)'\)/g)].map((m) => m[1]);
    expect(read.length).toBeGreaterThan(0);
    for (const name of read) expect(run(`/?${name}=1`).route, name).toBe('studio');
  });

  it('forgets the old signing in on this device, which no longer signs anyone in (D-187)', () => {
    const result = run('/', { 'ms.session': '{"kind":"device","since":1}' });
    expect(result).toMatchObject({ route: 'landing', url: '/' });
    expect(result.stored.has('ms.session')).toBe(false);
    // Alongside a real account's mark, only the old record goes.
    const both = run('/', { 'ms.session': '{"kind":"device","since":1}', ...SIGNED_IN });
    expect(both.route).toBe('studio');
    expect([...both.stored.keys()]).toEqual([SESSION_KEY]);
  });

  it('opens the pricing and order pages for everyone, signed in or not (D-188)', () => {
    for (const path of ['/pricing', '/order', '/team']) {
      expect(run(path), path).toMatchObject({ route: 'landing', url: path });
      expect(run(path, SIGNED_IN), path).toMatchObject({ route: 'landing', url: path });
      expect(run(`${path}/`, SIGNED_IN).route, path).toBe('landing');
    }
    expect(run('/order?plan=pro&billing=yearly', SIGNED_IN)).toMatchObject({ route: 'landing', url: '/order?plan=pro&billing=yearly' });
    // The editor's own links still open the editor.
    expect(run('/pricing?template=pop-float').route).toBe('studio');
  });

  it('opens /admin with the landing page’s code for everyone, signed in or not (D-189)', () => {
    // The console's own code decides what to show: "Not found" to anyone but an admin.
    expect(run('/admin')).toMatchObject({ route: 'landing', url: '/admin' });
    expect(run('/admin', SIGNED_IN)).toMatchObject({ route: 'landing', url: '/admin' });
    expect(run('/admin/', SIGNED_IN).route).toBe('landing');
    // Somewhere under it that is not the console is the landing page, as any unknown address.
    expect(run('/admin/elsewhere')).toMatchObject({ route: 'landing', url: '/' });
  });

  it('opens the legal pages for everyone, signed in or not (D-194)', () => {
    for (const path of LEGAL_PATHS) {
      expect(run(path), path).toMatchObject({ route: 'legal', url: path });
      expect(run(`${path}/`).route, path).toBe('legal');
      expect(run(path, SIGNED_IN), path).toMatchObject({ route: 'legal', url: path });
      expect(run(path).stored.has(SESSION_KEY), path).toBe(false);
    }
  });

  it('knows the same legal pages as the hosts (deploy/routes.ts)', () => {
    const listed = /LEGAL_PATHS = \[([^\]]+)\]/.exec(SOURCE)?.[1] ?? '';
    expect(listed.split(',').map((p) => p.trim().replace(/'/g, ''))).toEqual([...LEGAL_PATHS]);
  });

  it('shows the landing page at an address the app does not have', () => {
    expect(run('/nowhere')).toMatchObject({ route: 'landing', url: '/' });
  });

  it('opens the landing page when storage cannot be read', () => {
    const parsed = { pathname: '/', search: '', hash: '' };
    const dataset: Record<string, string> = {};
    runInNewContext(SOURCE, {
      location: parsed,
      localStorage: { getItem: () => { throw new Error('blocked'); } },
      history: { replaceState: () => undefined },
      document: { documentElement: { dataset }, getElementById: () => null },
      URLSearchParams,
    });
    expect(dataset['route']).toBe('landing');
  });
});

describe('every host serves the page at /studio (D-175)', () => {
  it('names every page: the studio, the landing site’s own pages and the legal pages (D-188, D-189, D-190, D-194)', () => {
    expect(PAGE_PATHS).toEqual(['/', '/studio', '/pricing', '/order', '/team', '/admin', ...LEGAL_PATHS]);
  });

  it('serves each legal page as the page itself, never cached', () => {
    for (const path of LEGAL_PATHS) {
      expect(headersFor(path)['Cache-Control'], path).toBe('no-cache');
      expect(cloudflareRedirects(), path).toContain(`${path} / 200`);
      expect(cloudflareHeaders(), path).toContain(`${path}\n  Cache-Control: no-cache`);
    }
  });

  it('sends the page’s own headers for /studio, never cached', () => {
    expect(headersFor('/studio')['Cache-Control']).toBe('no-cache');
    expect(headersFor('/studio?template=x')['Cache-Control']).toBe('no-cache');
    expect(cloudflareHeaders()).toContain('/studio\n  Cache-Control: no-cache');
  });

  it('rewrites /studio to the page on Cloudflare, Netlify and Apache', () => {
    // To `/`: Workers' asset layer answers `/index.html` with a redirect to `/` (D-187).
    expect(cloudflareRedirects()).toContain('/studio / 200');
    expect(cloudflareRedirects()).toContain('/pricing / 200');
    expect(cloudflareRedirects()).toContain('/order / 200');
    expect(headersFor('/pricing')['Cache-Control']).toBe('no-cache');
    // Cloudflare (Pages and Workers static assets) redirects any request for /index.html
    // to /, so a rewrite to it sent /studio and the legal pages to the landing page's address.
    expect(cloudflareRedirects()).not.toContain('/index.html');
    expect(apacheHtaccess()).toContain('RewriteRule ^ /index.html [L]');
  });

  it('serves /admin as the page, never cached and never listed by search engines (D-189)', () => {
    expect(cloudflareRedirects()).toContain('/admin / 200');
    expect(headersFor('/admin')).toMatchObject({ 'Cache-Control': 'no-cache', 'X-Robots-Tag': 'noindex, nofollow' });
    expect(headersFor('/pricing')['X-Robots-Tag']).toBeUndefined();
    expect(cloudflareHeaders()).toContain('/admin\n  Cache-Control: no-cache\n  X-Robots-Tag: noindex, nofollow');
    expect(apacheHtaccess()).toContain('Header set X-Robots-Tag "noindex, nofollow"');
  });
});
