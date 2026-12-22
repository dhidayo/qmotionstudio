import { expect, test, type Browser, type BrowserContext } from '@playwright/test';
import { SIGNED_OUT_STORAGE, seededState } from '../support/storage';
import { ORIGIN, asNewVisitor, openStudio, signInByApi, uniqueEmail } from './helpers';

/*
 * Design pictures in the account (D-221), on the real Worker: a design made
 * in one browser shows its picture, kind and shape on Home in another that
 * shares nothing but the account; the picture is served privately to its
 * owner only, and goes when the design is deleted.
 */

async function context(browser: Browser): Promise<BrowserContext> {
  const made = await browser.newContext({
    baseURL: ORIGIN,
    storageState: seededState(SIGNED_OUT_STORAGE, ORIGIN),
    serviceWorkers: 'block',
    viewport: { width: 1280, height: 800 },
  });
  await asNewVisitor(made);
  return made;
}

type Listed = { id: string; name: string; mode?: string | null; aspect?: string | null; picture?: string | null };

test('a design’s picture made on one device shows on Home on another, to its owner only', async ({ browser }) => {
  test.setTimeout(240_000);
  const email = uniqueEmail('pictures');
  const name = `Picture test ${Date.now().toString(36)}`;

  const firstContext = await context(browser);
  const first = await firstContext.newPage();
  await first.goto('/');
  await signInByApi(first, email);
  await openStudio(first, '/studio?template=pop-float&aspect=9:16&frozen=1500');
  // An edit, so the design is saved to the account and its picture drawn and sent. Manage designs
  // lists what is saved on this device, so it waits for the first save.
  await expect(first.locator('[data-save-state="saved"]')).toBeVisible({ timeout: 20_000 });
  await first.locator('[data-app-menu]').click();
  await first.getByRole('menuitem', { name: /^Find a design/ }).click();
  await first.getByRole('dialog', { name: 'Find a design' }).getByRole('option', { name: /^Manage designs/ }).click();
  await first.getByLabel('Design name').fill(name);
  await first.getByRole('button', { name: 'Close Manage designs' }).click();
  let listed: Listed | undefined;
  await expect.poll(async () => {
    const answer = await (await first.request.get('/api/cloud/projects')).json() as { projects: Listed[] };
    listed = answer.projects.find((p) => p.name === name);
    return typeof listed?.picture === 'string';
  }, { timeout: 90_000 }).toBe(true);
  expect(listed).toMatchObject({ aspect: '9:16' });
  expect(['showcase', 'motionAd']).toContain(listed?.mode);
  const id = listed?.id ?? '';

  // Served to its owner privately; never to someone else's account.
  const own = await first.request.get(`/api/cloud/projects/${id}/picture`);
  expect(own.status()).toBe(200);
  expect(own.headers()['cache-control']).toBe('private, no-cache');
  expect(own.headers()['x-content-type-options']).toBe('nosniff');
  expect(own.headers()['etag']).toBe(`"${listed?.picture ?? ''}"`);

  // Another browser, nothing in it but the account: Home shows the account's picture.
  const secondContext = await context(browser);
  const second = await secondContext.newPage();
  await second.goto('/');
  await signInByApi(second, email);
  await second.goto('/home');
  const card = second.locator(`[data-home-design="${id}"]`);
  await expect(card.locator('img[data-home-picture="account"]')).toBeVisible({ timeout: 30_000 });
  await expect(card.locator('[data-home-look]')).toContainText('9:16');

  const strangerContext = await context(browser);
  const stranger = await strangerContext.newPage();
  await stranger.goto('/');
  await signInByApi(stranger, uniqueEmail('stranger'));
  expect((await stranger.request.get(`/api/cloud/projects/${id}/picture`)).status()).toBe(404);

  // Deleted with the design.
  const gone = await first.request.delete(`/api/cloud/projects/${id}`, { headers: { Origin: ORIGIN } });
  expect(gone.status()).toBe(200);
  expect((await first.request.get(`/api/cloud/projects/${id}/picture`)).status()).toBe(404);

  await firstContext.close();
  await secondContext.close();
  await strangerContext.close();
});
