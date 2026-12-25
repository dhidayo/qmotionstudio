import { expect, test, type Page } from '@playwright/test';
import { asNewVisitor, openStudio, signInBySheet, uniqueEmail, watchCsp } from './helpers';

/**
 * Export with real accounts, under the Worker's security headers (D-187).
 *
 * The Content-Security-Policy is the one thing here that could quietly break
 * the app: the export runs in a worker, encodes with WebCodecs and hands the
 * file over through a blob address. So these export for real and fail on any
 * refusal the browser reports.
 */

const PRO_IMAGE = '/studio?template=pop-blowout&aspect=1:1&frozen=1500';
const FREE_VIDEO = '/studio?template=pop-float&aspect=1:1';

/** Keeps the download in the page, as tests/visual/export.spec.ts does. */
async function captureDownloads(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const store = globalThis as unknown as { __exported?: { size: number; name: string } };
    HTMLAnchorElement.prototype.click = function click(this: HTMLAnchorElement) {
      if (!this.download) return;
      const name = this.download;
      void fetch(this.href).then((r) => r.blob()).then((blob) => { store.__exported = { size: blob.size, name }; });
    };
  });
}

async function exported(page: Page, timeout = 120_000): Promise<{ size: number; name: string }> {
  const handle = await page.waitForFunction(
    () => (globalThis as unknown as { __exported?: { size: number; name: string } }).__exported,
    undefined,
    { timeout },
  );
  return await handle.jsonValue() as { size: number; name: string };
}

test.beforeEach(async ({ context }) => { await asNewVisitor(context); });

test('Export of a Pro design asks to sign in when signed out, then exports, all under the CSP', async ({ page }) => {
  test.setTimeout(120_000);
  const refusals = watchCsp(page);
  await captureDownloads(page);
  await openStudio(page, PRO_IMAGE);
  await page.waitForTimeout(800);
  await page.getByTitle(/^Export \(/).click();
  const dialog = page.getByRole('dialog', { name: 'Export' });
  await dialog.getByRole('button', { name: 'Export image' }).click();

  const sheet = page.getByRole('dialog', { name: 'Sign in to export' });
  await expect(sheet).toBeVisible();
  await expect(sheet).toContainText('This export uses Pro features (a Pro design).');
  await signInBySheet(page, uniqueEmail('export'));

  const file = await exported(page);
  expect(file.size).toBeGreaterThan(1000);
  expect(file.name).toMatch(/\.(png|jpe?g|webp)$/);
  // Signed in now: the next export does not ask.
  await dialog.getByRole('button', { name: 'Export again' }).click();
  await expect(dialog.getByRole('button', { name: 'Export again' })).toBeEnabled({ timeout: 30_000 });
  await expect(page.locator('[data-sign-in-sheet]')).toHaveCount(0);
  expect(refusals).toEqual([]);
});

test('a video export completes under the CSP, signed out', async ({ page }) => {
  test.setTimeout(240_000);
  const refusals = watchCsp(page);
  await captureDownloads(page);
  await openStudio(page, FREE_VIDEO);
  await page.waitForTimeout(800);
  await page.getByTitle(/^Export \(/).click();
  const dialog = page.getByRole('dialog', { name: 'Export' });
  // The window is drawn before it is asked what it holds: counting too early finds no "Save as".
  await expect(dialog.getByRole('heading', { name: 'Export' })).toBeVisible();
  const saveAs = dialog.getByRole('group', { name: 'Save as' });
  if (await saveAs.count() > 0) await saveAs.getByRole('button', { name: 'Video', exact: true }).click();
  await dialog.getByRole('button', { name: 'MP4 · H.264' }).click();
  await dialog.getByRole('button', { name: /^Export( again)?$/ }).last().click();
  const file = await exported(page, 200_000);
  expect(file.name).toMatch(/\.mp4$/);
  expect(file.size).toBeGreaterThan(10_000);
  await expect(page.locator('[data-sign-in-sheet]')).toHaveCount(0);
  expect(refusals).toEqual([]);
});

test('the page, its files and the API carry the security headers', async ({ request }) => {
  const page = await request.get('/');
  const headers = page.headers();
  const csp = headers['content-security-policy'] ?? '';
  expect(csp).toContain("default-src 'self'");
  expect(csp).toContain("frame-ancestors 'none'");
  expect(csp).toContain('https://challenges.cloudflare.com');
  expect(csp).not.toContain("'unsafe-eval'");
  expect(headers['strict-transport-security']).toBe('max-age=63072000; includeSubDomains');
  expect(headers['x-content-type-options']).toBe('nosniff');
  expect(headers['referrer-policy']).toBeTruthy();
  expect(headers['permissions-policy']).toContain('camera=()');
  // Voice-overs (D-240): the microphone for this site alone.
  expect(headers['permissions-policy']).toContain('microphone=(self)');

  const studio = await request.get('/studio');
  expect(studio.status()).toBe(200);
  expect(studio.headers()['content-security-policy']).toBe(csp);

  const asset = await request.get('/manifest.webmanifest');
  expect(asset.headers()['x-content-type-options']).toBe('nosniff');
  expect(asset.headers()['strict-transport-security']).toBeTruthy();

  const api = await request.get('/api/auth/get-session');
  expect(api.headers()['content-security-policy']).toBe("default-src 'none'; frame-ancestors 'none'");
  expect(api.headers()['cache-control']).toBe('no-store');
  expect(api.headers()['x-content-type-options']).toBe('nosniff');

  // The server's own files are not served.
  expect((await request.get('/.htaccess')).headers()['content-type'] ?? '').toContain('text/html');
  // Unknown API paths are a JSON 404, never the app's page.
  const unknown = await request.get('/api/nothing-here');
  expect(unknown.status()).toBe(404);
  expect(unknown.headers()['content-type']).toContain('application/json');
});

test.describe('the service worker', () => {
  test.use({ serviceWorkers: 'allow' });

  test('never answers or keeps /api', async ({ page }) => {
    test.setTimeout(90_000);
    await openStudio(page);
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
      if (!navigator.serviceWorker.controller) {
        await new Promise<void>((resolve) => {
          navigator.serviceWorker.addEventListener('controllerchange', () => { resolve(); }, { once: true });
        });
      }
    });
    // Asked through the controlled page, the API answers itself, never the cached app page.
    const answer = await page.evaluate(async () => {
      const response = await fetch('/api/auth/get-session');
      return { type: response.headers.get('Content-Type'), body: await response.text() };
    });
    expect(answer.type).toContain('application/json');
    await page.goto('/api/health');
    expect(await page.textContent('body')).toContain('"ok":true');
    const cached = await page.evaluate(async () => {
      const urls: string[] = [];
      for (const name of await caches.keys()) {
        for (const request of await (await caches.open(name)).keys()) urls.push(request.url);
      }
      return urls;
    });
    expect(cached.length).toBeGreaterThan(0);
    expect(cached.filter((url) => new URL(url).pathname.startsWith('/api'))).toEqual([]);
  });
});
