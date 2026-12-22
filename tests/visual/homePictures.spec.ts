import { expect, test, type Page, type Route } from '@playwright/test';
import { SIGNED_IN, SIGNED_OUT_STORAGE, seededState } from '../support/storage';

/**
 * Design pictures from the account on Home (D-221): a design that is only
 * in the account shows the account's picture, with its kind and shape; one
 * with no picture yet shows its shape drawn with its kind; a team design
 * shows its picture through the team's address; a design on this device
 * keeps its own picture and never asks the account. The card does not move
 * when a picture arrives. The API is a stand-in answered here; every
 * address is an example.test one.
 *
 * With HOME_SHOTS set to a folder, it also saves the review pictures there.
 */

test.use({ storageState: async ({ baseURL }, use) => { await use(seededState(SIGNED_OUT_STORAGE, baseURL ?? '')); } });

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const SHOTS = process.env['HOME_SHOTS'];

/** A tiny PNG, 4 by 3 pixels of the studio's clay. */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAIAAAA7ljmRAAAAEElEQVR4nGM4kucGRww4OQBdzhGhwp2U/gAAAABJRU5ErkJggg==', 'base64');

function json(route: Route, body: unknown, status = 200): Promise<void> {
  return route.fulfill({ status, contentType: 'application/json', headers: { 'Cache-Control': 'no-store' }, body: JSON.stringify(body) });
}

async function signedIn(page: Page, plan: 'free' | 'team'): Promise<void> {
  await page.addInitScript((mark) => { localStorage.setItem(mark.name, mark.value); }, SIGNED_IN);
  await page.route('**/api/auth/get-session', (route) => json(route, {
    session: { id: 's1', expiresAt: new Date(Date.now() + 30 * DAY).toISOString() },
    user: { id: 'u1', email: 'grace@acme.example.test', name: 'Grace Example', plan, planEndsAt: plan === 'team' ? new Date(Date.now() + 30 * DAY).toISOString() : null, planSeats: plan === 'team' ? 6 : null, role: 'user', image: null },
  }));
  await page.route('**/api/cloud/usage', (route) => json(route, { usedBytes: 312_000_000, limitBytes: 1_000_000_000, canUpload: true, canRead: true, versionsKept: 10 }));
}

type Asked = { pictures: string[] };

/** The account's designs and their pictures; each picture answers after `delayMs`. */
async function fakeAccount(page: Page, delayMs = 0): Promise<Asked> {
  const asked: Asked = { pictures: [] };
  const now = Date.now();
  await page.route('**/api/cloud/projects', (route) => json(route, {
    projects: [
      { id: 'prj_poster', name: 'Summer poster', updatedAt: now - HOUR, size: 900, currentVersion: 2, mode: 'motionAd', aspect: '9:16', picture: 'a'.repeat(64) },
      { id: 'prj_square', name: 'Price list', updatedAt: now - 2 * HOUR, size: 900, currentVersion: 1, mode: 'showcase', aspect: '1:1', picture: null },
      { id: 'prj_here', name: 'On this laptop', updatedAt: now - 3 * DAY, size: 900, currentVersion: 1, mode: 'showcase', aspect: '4:5', picture: 'b'.repeat(64) },
    ],
  }));
  await page.route(/\/api\/cloud\/(projects\/[^/]+|team\/[^/]+\/[^/]+)\/picture$/, async (route) => {
    asked.pictures.push(new URL(route.request().url()).pathname);
    if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
    await route.fulfill({ status: 200, contentType: 'image/png', headers: { 'Cache-Control': 'private, no-cache', ETag: '"a"' }, body: PNG });
  });
  return asked;
}

/** One design on this device, with its own picture, as the studio would have kept it. */
async function seedDevice(page: Page): Promise<void> {
  await page.goto('/home');
  await page.evaluate(async (png) => {
    const now = Date.now();
    const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0)).buffer;
    const put = (db: string, store: string, key: string, value: unknown): Promise<void> => new Promise((resolve, reject) => {
      const request = indexedDB.open(db);
      request.onupgradeneeded = () => { request.result.createObjectStore(store); };
      request.onerror = () => { reject(request.error ?? new Error('open')); };
      request.onsuccess = () => {
        const tx = request.result.transaction(store, 'readwrite');
        tx.objectStore(store).put(value, key);
        tx.oncomplete = () => { request.result.close(); resolve(); };
        tx.onerror = () => { reject(tx.error ?? new Error('write')); };
      };
    });
    const project = { id: 'prj_here', name: 'On this laptop', mode: 'showcase', aspect: '4:5', scenes: [{ inputs: { photos: [], logo: { mediaId: null }, look: {} } }], overlays: [], audio: [], brand: { logo: null }, createdAt: now - 9 * 86_400_000, updatedAt: now - 3 * 86_400_000 };
    await put('motion-studio-projects', 'projects', 'prj_here', { schemaVersion: 1, savedAt: now - 3 * 86_400_000, project });
    await put('motion-studio-summaries', 'summaries', 'prj_here', {
      id: 'prj_here', name: 'On this laptop', mode: 'showcase', aspect: '4:5', scenes: 1, createdAt: now - 9 * 86_400_000, savedAt: now - 3 * 86_400_000,
      picture: { type: 'image/png', bytes, at: now - 3 * 86_400_000 },
    });
    await put('motion-studio-cloud', 'cloud', 's:u1:prj_here', { version: 1, at: now - 3 * 86_400_000 });
  }, PNG.toString('base64'));
  await page.reload();
}

for (const [where, viewport] of [['computer', { width: 1280, height: 800 }], ['phone', { width: 390, height: 844 }]] as const) {
  test.describe(`Home's pictures from the account on a ${where}`, () => {
    test.use({ viewport, deviceScaleFactor: 2 });

    test('shows the account’s picture with kind and shape, the shape where there is none, and the device’s own first', async ({ page }) => {
      await signedIn(page, 'free');
      const asked = await fakeAccount(page);
      await seedDevice(page);
      const poster = page.locator('[data-home-design="prj_poster"]');
      await expect(poster.locator('img[data-home-picture="account"]')).toBeVisible({ timeout: 15_000 });
      await expect(poster.locator('[data-home-look]')).toHaveText('Video · 9:16');
      // Screen readers hear the card's visible words as its name (D-229), and the kind and shape as its description; the picture itself is hidden from them.
      await expect(poster).toHaveAccessibleName(/^Summer poster edited 1 h ago/);
      await expect(poster).toHaveAccessibleDescription('Video, 9 by 16.');
      await expect(poster.locator('.hm-thumb')).toHaveAttribute('aria-hidden', 'true');
      // In the account with no picture yet: its shape, with its kind and shape in words.
      await expect(page.locator('[data-home-design="prj_square"] [data-home-placeholder="showcase"]')).toContainText('Image · 1:1');
      // On this device with its own picture: that one, and the account is not asked for it.
      await expect(page.locator('[data-home-design="prj_here"] img[data-home-picture="device"]')).toBeVisible();
      expect([...new Set(asked.pictures)]).toEqual(['/api/cloud/projects/prj_poster/picture']);
      // Shown from an object URL made from what was fetched.
      expect(await poster.locator('img').getAttribute('src')).toMatch(/^blob:/);
      if (SHOTS !== undefined) {
        await page.evaluate(() => document.fonts.ready);
        await page.screenshot({ path: `${SHOTS}/home-pictures-${where}.png` });
      }
    });

    test('a picture arriving moves nothing on the page', async ({ page }) => {
      await signedIn(page, 'free');
      await fakeAccount(page, 800);
      await page.goto('/home');
      const poster = page.locator('[data-home-design="prj_poster"]');
      await expect(poster.locator('[data-home-placeholder="motionAd"]')).toBeVisible({ timeout: 15_000 });
      const before = await poster.boundingBox();
      const nextCard = await page.locator('[data-home-design="prj_square"]').boundingBox();
      await expect(poster.locator('img[data-home-picture="account"]')).toBeVisible();
      expect(await poster.boundingBox()).toEqual(before);
      expect(await page.locator('[data-home-design="prj_square"]').boundingBox()).toEqual(nextCard);
    });
  });
}

test.describe('a team design’s picture', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('comes through the team’s address, with its kind and shape', async ({ page }) => {
    await signedIn(page, 'team');
    const asked = await fakeAccount(page);
    const now = Date.now();
    await page.route('**/api/team', (route) => json(route, { context: { ownerId: 'u1', role: 'viewer', active: true, endsAt: now + 30 * DAY }, team: null, membership: null, domainSetup: null }));
    await page.route('**/api/cloud/team', (route) => json(route, {
      team: { ownerId: 'u1', role: 'viewer', active: true, endsAt: now + 30 * DAY },
      designs: [
        { ownerId: 'm1', ownerName: 'Ada Example', projectId: 'prj_board', name: 'Café menu board', updatedAt: now - 3 * HOUR, currentVersion: 4, sharedAt: now - 3 * DAY, openThreads: 0, unread: 0, mode: 'showcase', aspect: '4:5', picture: 'c'.repeat(64) },
        { ownerId: 'm2', ownerName: 'Alan Example', projectId: 'prj_reel', name: 'Opening reel', updatedAt: now - 4 * HOUR, currentVersion: 1, sharedAt: now - 3 * DAY, openThreads: 0, unread: 0, mode: 'motionAd', aspect: '16:9', picture: null },
      ],
    }));
    await page.route('**/api/team/messages/unread', (route) => json(route, { total: 0, messages: 0, mentions: 0 }));
    await page.route('**/api/team/messages/inbox', (route) => json(route, { unread: 0, items: [] }));
    await page.goto('/home');
    // Home's dashboard (D-229) shows the team's designs as cards under its "Shared with team" chip.
    await page.locator('[data-home-chip="shared"]').click();
    const board = page.locator('[data-home-team-design="m1.prj_board"]');
    await expect(board.locator('img[data-home-picture="account"]')).toBeVisible({ timeout: 15_000 });
    await expect(board.locator('[data-home-look]')).toHaveText('Image · 4:5');
    await expect(page.locator('[data-home-team-design="m2.prj_reel"] [data-home-placeholder="motionAd"]')).toContainText('Video · 16:9');
    expect(asked.pictures).toContain('/api/cloud/team/m1/prj_board/picture');
  });
});
