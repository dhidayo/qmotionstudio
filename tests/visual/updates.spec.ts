import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { headersFor } from '../../deploy/headers';
import { SIGNED_OUT_STORAGE, seededState } from '../support/storage';

/**
 * New versions reach an open page by themselves (D-205), with two real
 * builds: build A is served and installed, the server then serves build B,
 * and the open page moves to B without anything being pressed.
 *
 * A and B are copies of the production build in dist/ (`npm run build`
 * first), differing as two deploys do: B's page says "B", and B's service
 * worker lists the page under a new revision, so its bytes differ and the
 * browser sees a new worker. Building the app twice would take minutes and
 * prove nothing more: what changes between deploys, as far as the worker and
 * the page are concerned, is the worker file and the files it lists.
 *
 * Served by a small server here with the headers every host sends
 * (deploy/headers.ts `headersFor`): the page, the worker and the manifest
 * no-cache, as a host must for any of this to work.
 *
 * "The tab is shown again" is the page's own `visibilitychange`, sent here
 * because a test's tab never goes into the background; the page then asks
 * for a new version, as it does on load and every 30 minutes.
 */

const DIST = join(process.cwd(), 'dist');
const BUILT = existsSync(join(DIST, 'sw.js'));
test.skip(!BUILT, 'Needs the production build in dist/: run `npm run build` first.');
test.skip(process.env['PW_PROD'] === '1', 'Serves its own copies of the build.');
test.use({ serviceWorkers: 'allow' });
// Each test installs a worker in a fresh context; they do not share a server.
test.describe.configure({ mode: 'serial' });

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.webp': 'image/webp', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.wav': 'audio/wav', '.webm': 'video/webm',
};

type Build = 'A' | 'B';

/** Makes a copy of dist/ as one build: its page marked, and its worker listing the page under the build's own revision. */
function makeBuild(root: string, name: Build, { promptWorker = false } = {}): string {
  const dir = join(root, name + (promptWorker ? '-prompt' : ''));
  cpSync(DIST, dir, { recursive: true });
  const page = join(dir, 'index.html');
  writeFileSync(page, readFileSync(page, 'utf8').replace('</head>', `<meta name="ms-build" content="${name}"></head>`));
  const worker = join(dir, 'sw.js');
  let code = readFileSync(worker, 'utf8').replace(/\{url:"index\.html",revision:"[^"]*"\}/, `{url:"index.html",revision:"build-${name}"}`);
  if (!code.includes(`revision:"build-${name}"`)) throw new Error('The worker no longer lists index.html as expected.');
  if (promptWorker) {
    // The worker before D-205: it waits for a SKIP_WAITING message from the page instead of taking over itself.
    code = code.replace('self.skipWaiting(),', 'self.addEventListener("message",e=>{e.data&&"SKIP_WAITING"===e.data.type&&self.skipWaiting()}),');
    if (code.includes('self.skipWaiting(),s.clientsClaim')) throw new Error('Could not make the waiting worker.');
  }
  writeFileSync(worker, code);
  return dir;
}

type Host = { readonly origin: string; serve: (dir: string) => void; close: () => Promise<void> };

/** Serves one build's folder at a time, like a host after a deploy; any address that is not a file is the page. */
async function host(first: string): Promise<Host> {
  let dir = first;
  const server: Server = createServer((request, response) => {
    const path = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname);
    const file = extname(path) === '' ? 'index.html' : normalize(path).replace(/^([/\\])+/, '');
    const full = join(dir, file);
    if (!full.startsWith(dir) || !existsSync(full)) {
      response.writeHead(404, { 'Content-Type': 'text/plain' });
      response.end('Not found');
      return;
    }
    response.writeHead(200, { ...headersFor(path), 'Content-Type': TYPES[extname(full)] ?? 'application/octet-stream' });
    response.end(readFileSync(full));
  });
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  const address = server.address();
  const port = typeof address === 'object' && address !== null ? address.port : 0;
  return {
    origin: `http://localhost:${String(port)}`,
    serve: (next) => { dir = next; },
    close: () => new Promise<void>((resolve) => { server.close(() => { resolve(); }); }),
  };
}

const builtAs = (page: Page): Promise<string | null> => page.locator('meta[name="ms-build"]').getAttribute('content');

/** Opens the studio, which sets the worker up once it is idle (src/pwa.ts), and waits until the worker is in charge. */
async function install(context: BrowserContext, origin: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`${origin}/studio?template=pop-float&aspect=1:1&frozen=1500`);
  await page.waitForSelector('canvas', { timeout: 30_000 });
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: 45_000 });
  return page;
}

/** What happens when the tab is shown again: the page asks for a new version. Nothing on the page is pressed. */
async function tabShownAgain(page: Page): Promise<void> {
  await page.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); });
}

let root = '';
let A = '';
let B = '';
let promptA = '';

test.beforeAll(() => {
  if (!BUILT) return;
  root = mkdtempSync(join(tmpdir(), 'ms-updates-'));
  A = makeBuild(root, 'A');
  B = makeBuild(root, 'B');
  promptA = makeBuild(root, 'A', { promptWorker: true });
});

test.afterAll(() => { if (root !== '') rmSync(root, { recursive: true, force: true }); });

test('a site page moves from build A to build B by itself', async ({ browser }) => {
  test.setTimeout(120_000);
  const server = await host(A);
  const context = await browser.newContext({ serviceWorkers: 'allow', storageState: seededState(SIGNED_OUT_STORAGE, server.origin) });
  try {
    const studio = await install(context, server.origin);
    await studio.close();
    // The home page, which the worker answers from its own copy of build A.
    const page = await context.newPage();
    await page.goto(`${server.origin}/`);
    await expect.poll(() => builtAs(page)).toBe('A');
    await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);

    server.serve(B);
    await tabShownAgain(page);
    // The new worker installs, takes over, and the page reloads into B: nothing pressed.
    await expect.poll(() => builtAs(page), { timeout: 45_000 }).toBe('B');
    expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.waiting ?? null)).toBeNull();
  } finally {
    await context.close();
    await server.close();
  }
});

test('the studio moves to B quietly when its project is saved and nothing is being edited', async ({ browser }) => {
  test.setTimeout(120_000);
  const server = await host(A);
  const context = await browser.newContext({ serviceWorkers: 'allow', storageState: seededState(SIGNED_OUT_STORAGE, server.origin) });
  try {
    const page = await install(context, server.origin);
    expect(await builtAs(page)).toBe('A');
    await page.locator('body').evaluate((body) => { (body as HTMLElement).focus(); });
    server.serve(B);
    await tabShownAgain(page);
    await expect.poll(() => builtAs(page), { timeout: 45_000 }).toBe('B');
    await page.waitForSelector('canvas', { timeout: 30_000 });
  } finally {
    await context.close();
    await server.close();
  }
});

test('the studio keeps work open over it, and says a new version is ready instead', async ({ browser }) => {
  test.setTimeout(120_000);
  const server = await host(A);
  const context = await browser.newContext({ serviceWorkers: 'allow', storageState: seededState(SIGNED_OUT_STORAGE, server.origin) });
  try {
    const page = await install(context, server.origin);
    // A window open over the editor: the account's.
    await page.locator('[data-account-button]').first().click();
    await expect(page.getByRole('dialog', { name: 'Account' })).toBeVisible();
    server.serve(B);
    await tabShownAgain(page);
    const notice = page.locator('[data-toast]').filter({ hasText: 'A new version of' });
    await expect(notice).toBeVisible({ timeout: 45_000 });
    expect(await builtAs(page)).toBe('A');
    // Its Reload takes the new version.
    await notice.getByRole('button', { name: 'Reload' }).click();
    await expect.poll(() => builtAs(page), { timeout: 30_000 }).toBe('B');
  } finally {
    await context.close();
    await server.close();
  }
});

test('a device still on the old waiting worker gets B on its next visit, with nothing pressed', async ({ browser }) => {
  test.setTimeout(120_000);
  // Build A's worker waits to be told, as every worker before D-205 did.
  const server = await host(promptA);
  const context = await browser.newContext({ serviceWorkers: 'allow', storageState: seededState(SIGNED_OUT_STORAGE, server.origin) });
  try {
    const studio = await install(context, server.origin);
    await studio.close();
    server.serve(B);
    // Its next visit: the browser asks for the worker, B's installs and, by its own code, takes over.
    const page = await context.newPage();
    await page.goto(`${server.origin}/`);
    // B taking over reloads the page by its own code, which can end a check part-way: that check counts as "not yet".
    await expect.poll(async () => page.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      return registration !== undefined && registration.waiting === null && registration.installing === null && registration.active !== null;
    }).catch(() => false), { timeout: 45_000 }).toBe(true);
    // B is in charge: the page is B now, or on the next visit at the latest.
    await expect.poll(async () => {
      if (await builtAs(page).catch(() => null) === 'B') return 'B';
      // A visit of its own; the page may be reloading into B by itself already, which cancels this one.
      await page.goto(`${server.origin}/`).catch(() => undefined);
      await page.waitForLoadState().catch(() => undefined);
      return builtAs(page).catch(() => null);
    }, { timeout: 45_000 }).toBe('B');
  } finally {
    await context.close();
    await server.close();
  }
});
