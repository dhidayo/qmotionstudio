import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { SIGNED_IN_MARK as SESSION_KEY } from '../account/account';
import { HOME_MARK } from '../account/home';
import { PAGE_PATHS, cloudflareHeaders, cloudflareRedirects, apacheHtaccess, headersFor } from '../../deploy/headers';
import { LEGAL_PATHS } from '../../deploy/routes';
import { TEAM_SECTION_PATHS } from '../landing/pricing/team/paths';

/**
 * `public/route-boot.js` decides, before anything draws, whether an address
 * is the landing page or the studio (D-175). A plain script, so it is run
 * here as the page runs it, with a pretend location, storage and history.
 */

const SOURCE = readFileSync(new URL('../../public/route-boot.js', import.meta.url), 'utf8');

type Run = { route: string | undefined; url: string; stored: Map<string, string>; applied: string[] };

function run(url: string, stored: Record<string, string> = {}, session: Record<string, string> = {}): Run & { session: Map<string, string> } {
  const parsed = new URL(url, 'https://example.test');
  const store = new Map(Object.entries(stored));
  const tab = new Map(Object.entries(session));
  let current = `${parsed.pathname}${parsed.search}${parsed.hash}`;
  const dataset: Record<string, string> = {};
  // Every template the page holds, by id; the ones the script copies into the head are kept in order.
  const applied: string[] = [];
  const fake = {
    location: { pathname: parsed.pathname, search: parsed.search, hash: parsed.hash },
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
      removeItem: (k: string) => { store.delete(k); },
    },
    sessionStorage: {
      getItem: (k: string) => tab.get(k) ?? null,
      setItem: (k: string, v: string) => { tab.set(k, v); },
      removeItem: (k: string) => { tab.delete(k); },
    },
    history: { state: null, replaceState: (_s: unknown, _t: string, next: string) => { current = next; } },
    document: {
      documentElement: { dataset },
      getElementById: (id: string) => ({ content: { cloneNode: () => id } }),
      head: { appendChild: (copy: string) => { applied.push(copy); } },
    },
    URLSearchParams,
    JSON,
    Date,
  };
  runInNewContext(SOURCE, fake);
  return { route: dataset['route'], url: current, stored: store, session: tab, applied };
}

/** The mark the app keeps once the server says this browser is signed in (D-187). */
const SIGNED_IN = { [SESSION_KEY]: '1' };

describe('each page’s downloads start at once (D-175, D-236)', () => {
  it('fetches the hero stills on the landing page itself, and on no other page', () => {
    expect(run('/').applied).toEqual(['landing-preload', 'hero-preload']);
    expect(run('/index.html').applied).toEqual(['landing-preload', 'hero-preload']);
    // Signed in, `/` is Home: no hero there.
    expect(run('/', SIGNED_IN).applied).toEqual(['landing-preload']);
    // Signed in and sent to a section of the landing page: the landing page, with its hero.
    expect(run('/', SIGNED_IN, { [HOME_MARK]: '1' }).applied).toEqual(['landing-preload', 'hero-preload']);
    for (const url of ['/home', '/designs', '/pricing', '/help', '/nowhere']) expect(run(url).applied).toEqual(['landing-preload']);
    expect(run('/privacy').applied).toEqual(['legal-preload']);
    expect(run('/studio').applied).toEqual(['studio-preload']);
    expect(run('/?template=pop-float').applied).toEqual(['studio-preload']);
  });
});

describe('the address decides the page (D-175)', () => {
  it('shows the landing page at / to someone not signed in', () => {
    expect(run('/')).toMatchObject({ route: 'landing', url: '/' });
  });

  it('sends a signed-in visit to / to Home, at /home (D-213)', () => {
    expect(run('/', SIGNED_IN)).toMatchObject({ route: 'landing', url: '/home' });
    expect(run('/index.html', SIGNED_IN)).toMatchObject({ route: 'landing', url: '/home' });
  });

  it('opens Home at /home with the site’s code, signed in or out (D-213)', () => {
    expect(run('/home')).toMatchObject({ route: 'landing', url: '/home' });
    expect(run('/home/')).toMatchObject({ route: 'landing', url: '/home/' });
    expect(run('/home', SIGNED_IN)).toMatchObject({ route: 'landing', url: '/home' });
    expect(run('/home').stored.has(SESSION_KEY)).toBe(false);
  });

  it('opens the library at /designs with the site’s code, signed in or out, its choices kept (D-219)', () => {
    expect(run('/designs')).toMatchObject({ route: 'landing', url: '/designs' });
    expect(run('/designs?view=starred&q=sale', SIGNED_IN)).toMatchObject({ route: 'landing', url: '/designs?view=starred&q=sale' });
    expect(cloudflareRedirects()).toContain('/designs / 200');
  });

  it('keeps deep links in the studio when signed in: a design, a comment, a template', () => {
    for (const url of ['/studio?project=prj_1', '/studio?design=m1.prj_2&comment=c1', '/studio?new=image', '/?template=pop-float']) {
      const result = run(url, SIGNED_IN);
      expect(result.route, url).toBe('studio');
      expect(result.url, url).toBe(url.startsWith('/studio') ? url : `/studio${url.slice(1)}`);
    }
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
    expect(both.url).toBe('/home');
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
    // Somewhere under it that is not the console is "Page not found", as any unknown address (D-231).
    expect(run('/admin/elsewhere')).toMatchObject({ route: 'landing', url: '/admin/elsewhere' });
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

  it('opens the profile page and every team console section with the site’s code, signed in or not (D-204)', () => {
    for (const path of ['/account', ...TEAM_SECTION_PATHS]) {
      expect(run(path), path).toMatchObject({ route: 'landing', url: path });
      expect(run(path, SIGNED_IN), path).toMatchObject({ route: 'landing', url: path });
      expect(run(`${path}/`, SIGNED_IN).route, path).toBe('landing');
    }
    // Only plain section names: anything else under /team is an address the app does not have, never the studio (D-231).
    expect(run('/team/People%2e', SIGNED_IN)).toMatchObject({ route: 'landing', url: '/team/People%2e' });
    expect(run('/team/people?template=pop-float').route).toBe('studio');
  });

  it('opens the Inbox with the site’s code, and sends an old /mentions link to its mentions (D-206)', () => {
    expect(run('/inbox')).toMatchObject({ route: 'landing', url: '/inbox' });
    expect(run('/inbox?c=abc-123', SIGNED_IN)).toMatchObject({ route: 'landing', url: '/inbox?c=abc-123' });
    expect(run('/mentions', SIGNED_IN)).toMatchObject({ route: 'landing', url: '/inbox?view=mentions' });
    expect(run('/mentions/')).toMatchObject({ route: 'landing', url: '/inbox?view=mentions' });
  });

  it('shows the landing page signed in after one of its section links was followed in this tab (D-204, D-216)', () => {
    const home = { [HOME_MARK]: '1' };
    expect(run('/', SIGNED_IN, home)).toMatchObject({ route: 'landing', url: '/' });
    // Without the mark, signed in goes to Home (D-213).
    expect(run('/', SIGNED_IN)).toMatchObject({ route: 'landing', url: '/home' });
    // An editor link still opens the editor.
    expect(run('/?template=pop-float', SIGNED_IN, home).route).toBe('studio');
    // Opening the studio or Home forgets the mark, so the next visit to / goes to Home again.
    for (const path of ['/studio', '/home']) {
      const opened = run(path, SIGNED_IN, home);
      expect(opened.session.has(HOME_MARK), path).toBe(false);
      expect(run('/', SIGNED_IN, Object.fromEntries(opened.session)).url, path).toBe('/home');
    }
  });


  it('knows the same home mark as the app (src/account/home.ts)', () => {
    expect(SOURCE).toContain(`var HOME_MARK = '${HOME_MARK}';`);
  });

  it('keeps an address the app does not have as typed, for "Page not found", signed in or out (D-231)', () => {
    for (const url of ['/nowhere', '/studoi', '/pricing/extra', '/home/x', '/studio/anything', '/nowhere?ref=x#top']) {
      for (const stored of [{}, SIGNED_IN]) {
        const result = run(url, stored);
        // The site's code, never the studio: a typing mistake must not make a new design.
        expect(result, url).toMatchObject({ route: 'landing', url });
      }
    }
  });

  it('still opens the editor’s own links at an unknown address, as at / (D-175)', () => {
    expect(run('/nowhere?template=pop-float', SIGNED_IN)).toMatchObject({ route: 'studio', url: '/studio?template=pop-float' });
  });

  it('keeps every deep link working alongside "Page not found" (D-231)', () => {
    const cases: readonly [string, Record<string, string>, string, string][] = [
      ['/studio?project=prj_1', SIGNED_IN, 'studio', '/studio?project=prj_1'],
      ['/studio?new=image', {}, 'studio', '/studio?new=image'],
      ['/studio?new=video', SIGNED_IN, 'studio', '/studio?new=video'],
      ['/studio?design=m1.prj_2', SIGNED_IN, 'studio', '/studio?design=m1.prj_2'],
      ['/mentions', SIGNED_IN, 'landing', '/inbox?view=mentions'],
      ['/privacy', SIGNED_IN, 'legal', '/privacy'],
      ['/help', {}, 'landing', '/help'],
      ['/help/', SIGNED_IN, 'landing', '/help/'],
      ['/', {}, 'landing', '/'],
      ['/', SIGNED_IN, 'landing', '/home'],
    ];
    for (const [url, stored, route, after] of cases) expect(run(url, stored), url).toMatchObject({ route, url: after });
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
  it('names every page: the studio, the landing site’s own pages, the team console and profile, and the legal pages (D-188, D-189, D-190, D-194, D-204)', () => {
    expect(PAGE_PATHS).toEqual(['/', '/studio', '/home', '/designs', '/pricing', '/order', '/team', ...TEAM_SECTION_PATHS, '/admin', '/account', '/inbox', '/mentions', '/help', ...LEGAL_PATHS]);
  });

  it('serves each legal page as the page itself, never cached', () => {
    for (const path of LEGAL_PATHS) {
      expect(headersFor(path)['Cache-Control'], path).toBe('no-cache');
      expect(cloudflareRedirects(), path).toContain(`${path} / 200`);
      expect(cloudflareHeaders(), path).toContain(`${path}\n  Cache-Control: no-cache`);
    }
  });

  it('serves the profile page and the team console’s sections as the page, never cached (D-204)', () => {
    for (const path of ['/account', ...TEAM_SECTION_PATHS]) {
      expect(headersFor(path)['Cache-Control'], path).toBe('no-cache');
      expect(cloudflareHeaders(), path).toContain(`${path}\n  Cache-Control: no-cache`);
    }
    expect(cloudflareRedirects()).toContain('/account / 200');
    expect(cloudflareRedirects()).toContain('/team/* / 200');
  });

  it('serves the Inbox and the old /mentions address as the page, never cached (D-206)', () => {
    for (const path of ['/inbox', '/mentions']) {
      expect(headersFor(path)['Cache-Control'], path).toBe('no-cache');
      expect(cloudflareRedirects(), path).toContain(`${path} / 200`);
    }
  });

  it('serves Help as the page, never cached (D-231)', () => {
    expect(cloudflareRedirects()).toContain('/help / 200');
    expect(headersFor('/help')['Cache-Control']).toBe('no-cache');
  });

  it('serves Home as the page, never cached and never listed by search engines (D-213, D-216)', () => {
    expect(cloudflareRedirects()).toContain('/home / 200');
    expect(headersFor('/home')).toMatchObject({ 'Cache-Control': 'no-cache', 'X-Robots-Tag': 'noindex, nofollow' });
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
