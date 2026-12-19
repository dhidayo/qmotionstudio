import { expect, test, type Page, type Route } from '@playwright/test';
import { SIGNED_IN, SIGNED_OUT_STORAGE, seededState } from '../support/storage';

/**
 * Home, `/home` (D-213, D-216): signed out with designs on this device (the
 * Protect your work notice), signed in on Free (Back up now, where each
 * design is saved, the storage line, no team sections), a team member (For
 * you and Shared with your team), and an empty Home, each at a computer's
 * and a phone's width. The API is a stand-in answered here; every address is
 * an example.test one. Designs are written straight into this browser's
 * IndexedDB, as the studio would have saved them.
 *
 * With HOME_SHOTS set to a folder, it also saves the review pictures there.
 */

test.use({ storageState: async ({ baseURL }, use) => { await use(seededState(SIGNED_OUT_STORAGE, baseURL ?? '')); } });

const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };
const SHOTS = process.env['HOME_SHOTS'];
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS === undefined) return;
  // The skeletons settle and the fonts are in before the picture is taken.
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

function json(route: Route, body: unknown, status = 200): Promise<void> {
  return route.fulfill({ status, contentType: 'application/json', headers: { 'Cache-Control': 'no-store' }, body: JSON.stringify(body) });
}

type Seed = { readonly id: string; readonly name: string; readonly mode: 'showcase' | 'motionAd'; readonly aspect: string; readonly ago: number };

/** Writes designs (and, for some, cloud sync marks) into IndexedDB the way the studio does, then reloads. */
async function seedDesigns(page: Page, designs: readonly Seed[], marks: Readonly<Record<string, number>> = {}, account = 'u1'): Promise<void> {
  await page.goto('/home');
  await page.evaluate(async ({ designs, marks, account }) => {
    const now = Date.now();
    const put = (db: string, store: string, entries: readonly (readonly [string, unknown])[]): Promise<void> => new Promise((resolve, reject) => {
      const request = indexedDB.open(db);
      request.onupgradeneeded = () => { request.result.createObjectStore(store); };
      request.onerror = () => { reject(request.error ?? new Error('open')); };
      request.onsuccess = () => {
        const tx = request.result.transaction(store, 'readwrite');
        for (const [key, value] of entries) tx.objectStore(store).put(value, key);
        tx.oncomplete = () => { request.result.close(); resolve(); };
        tx.onerror = () => { reject(tx.error ?? new Error('write')); };
      };
    });
    await put('motion-studio-projects', 'projects', designs.map((d) => [d.id, {
      schemaVersion: 1,
      savedAt: now - d.ago,
      project: { id: d.id, name: d.name, mode: d.mode, aspect: d.aspect, scenes: [{ inputs: { photos: [], logo: { mediaId: null }, look: {} } }], overlays: [], audio: [], brand: { logo: null }, createdAt: now - d.ago - 86_400_000, updatedAt: now - d.ago },
    }] as const));
    await put('motion-studio-cloud', 'cloud', Object.entries(marks).map(([id, at]) => [`s:${account}:${id}`, { version: 1, at: now - at }] as const));
  }, { designs, marks, account });
  await page.reload();
}

const DESIGNS: readonly Seed[] = [
  { id: 'prj_spring', name: 'Spring sale', mode: 'showcase', aspect: '1:1', ago: 2 * HOUR },
  { id: 'prj_menu', name: 'Café menu board', mode: 'motionAd', aspect: '16:9', ago: 5 * HOUR },
  { id: 'prj_story', name: 'Weekend story', mode: 'showcase', aspect: '9:16', ago: DAY + HOUR },
  { id: 'prj_launch', name: 'Launch teaser', mode: 'motionAd', aspect: '9:16', ago: 4 * DAY },
  { id: 'prj_cover', name: 'Podcast cover', mode: 'showcase', aspect: '4:5', ago: 9 * DAY },
];

async function signedIn(page: Page, plan: 'free' | 'team', id = 'u1'): Promise<void> {
  await page.addInitScript((mark) => { localStorage.setItem(mark.name, mark.value); }, SIGNED_IN);
  await page.route('**/api/auth/get-session', (route) => json(route, {
    session: { id: 's1', expiresAt: new Date(Date.now() + 30 * DAY).toISOString() },
    user: { id, email: 'grace@acme.example.test', name: 'Grace Example', plan, planEndsAt: plan === 'team' ? new Date(Date.now() + 30 * DAY).toISOString() : null, planSeats: plan === 'team' ? 6 : null, role: 'user', image: null },
  }));
  await page.route('**/api/cloud/usage', (route) => json(route, { usedBytes: 312_000_000, limitBytes: plan === 'team' ? 50_000_000_000 : 1_000_000_000, canUpload: true, canRead: true, versionsKept: 10 }));
}

type Calls = { readonly saved: string[]; readonly readOne: unknown[]; readAll: number };

async function fakeCloud(page: Page, projects: readonly { id: string; name: string; ago: number }[]): Promise<Calls> {
  const calls: Calls = { saved: [], readOne: [], readAll: 0 };
  await page.route('**/api/cloud/projects', (route) => json(route, {
    projects: projects.map((p) => ({ id: p.id, name: p.name, updatedAt: Date.now() - p.ago, size: 1000, currentVersion: 1 })),
  }));
  await page.route('**/api/cloud/projects/*', (route) => {
    const id = new URL(route.request().url()).pathname.split('/').pop() ?? '';
    if (route.request().method() === 'PUT') calls.saved.push(id);
    return json(route, { version: 2 });
  });
  return calls;
}

async function fakeTeam(page: Page, calls: Calls, role: 'owner' | 'viewer' = 'owner'): Promise<void> {
  const now = Date.now();
  await page.route('**/api/team', (route) => json(route, { context: { ownerId: 'u1', role, active: true, endsAt: now + 30 * DAY }, team: null, membership: null, domainSetup: null }));
  await page.route('**/api/cloud/team', (route) => json(route, {
    team: { ownerId: 'u1', role, active: true, endsAt: now + 30 * DAY },
    designs: [
      { ownerId: 'm1', ownerName: 'Ada Example', projectId: 'prj_board', name: 'Café menu board v2', updatedAt: now - 3 * HOUR, currentVersion: 4, sharedAt: now - 3 * DAY, openThreads: 2, unread: 1 },
      { ownerId: 'u1', ownerName: 'Grace Example', projectId: 'prj_spring', name: 'Spring sale', updatedAt: now - 2 * HOUR, currentVersion: 3, sharedAt: now - DAY, openThreads: 0, unread: 0 },
      { ownerId: 'm2', ownerName: 'Alan Example', projectId: 'prj_poster', name: 'Summer poster', updatedAt: now - 2 * DAY, currentVersion: 1, sharedAt: now - 2 * DAY, openThreads: 1 },
    ],
  }));
  await page.route('**/api/team/messages/unread', (route) => json(route, { total: 4, messages: 1, mentions: 3 }));
  await page.route('**/api/team/messages/inbox', (route) => json(route, {
    unread: 4,
    items: [
      { kind: 'comment-on-yours', id: 'c-y1', ownerId: 'u1', projectId: 'prj_spring', designName: 'Spring sale', authorName: 'Alan Example', excerpt: 'Can the price be bigger on the second line?', createdAt: now - 20 * 60_000, unread: true },
      { kind: 'message-mention', id: 'mm1', conversationId: 'c-team', conversationKind: 'team', conversationTitle: 'Team chat', authorName: 'Ada Example', excerpt: '@Grace Example the launch teaser is ready for a look', createdAt: now - 2 * HOUR, unread: true },
      { kind: 'comment-mention', id: 'c-m1', ownerId: 'm1', projectId: 'prj_board', designName: 'Café menu board v2', authorName: 'Ada Example', excerpt: '@Grace Example which photo for the soup?', createdAt: now - 50 * 60_000, unread: true },
      { kind: 'comment-mention', id: 'c-old', ownerId: 'm1', projectId: 'prj_board', designName: 'Café menu board v2', authorName: 'Ada Example', excerpt: 'Already read', createdAt: now - DAY, unread: false },
    ],
  }));
  await page.route('**/api/team/messages/inbox/read-one', (route) => { calls.readOne.push(route.request().postDataJSON()); return json(route, { ok: true }); });
  await page.route('**/api/team/messages/inbox/read', (route) => { calls.readAll += 1; return json(route, { ok: true }); });
}

/** One column, nothing wider than the screen (WCAG 1.4.10). */
async function noSidewaysScroll(page: Page): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
}

for (const [where, viewport] of [['computer', DESKTOP], ['phone', PHONE]] as const) {
  test.describe(`Home on a ${where}`, () => {
    test.use({ viewport, deviceScaleFactor: 2 });

    test('signed out with designs: listed, "On this device only", and the sign-in notice', async ({ page }) => {
      await seedDesigns(page, DESIGNS);
      const cards = page.locator('[data-home-design]');
      await expect(cards).toHaveCount(5, { timeout: 15_000 });
      // Newest first, each one link named by the design, into the studio by its address.
      await expect(cards.first()).toHaveAccessibleName('Spring sale');
      await expect(cards.first()).toHaveAttribute('href', '/studio?project=prj_spring');
      await expect(cards.first()).toContainText('edited 2 h ago');
      await expect(cards.first().locator('[data-where]')).toHaveText('On this device only');
      await expect(page.locator('[data-home-placeholder="motionAd"]').first()).toContainText('Video · 16:9');
      const notice = page.locator('[data-home-notice="sign-in"]');
      await expect(notice).toContainText('Your designs are saved only in this browser. Sign in to keep them safe in your account.');
      await expect(notice.locator('[data-home-sign-in]')).toBeVisible();
      await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toHaveCount(1);
      await expect(page.locator('[data-home-for-you], [data-home-shared], [data-home-storage]')).toHaveCount(0);
      // The bar: "Your designs" is this page, and Create stands for Open Studio.
      if (viewport === DESKTOP) await expect(page.locator('.lp-links [data-site-nav="designs"]')).toHaveAttribute('aria-current', 'page');
      await noSidewaysScroll(page);
      await shot(page, `home-signed-out-${where}`);
      await page.locator('[data-home-create-button]').click();
      await expect(page.locator('[data-home-create-menu] a').first()).toHaveAttribute('href', '/studio?new=image');
      await page.keyboard.press('Escape');
      await expect(page.locator('[data-home-create-menu]')).toBeHidden();
      await expect(page.locator('[data-home-create-button]')).toBeFocused();
      // Put away: gone, and still gone after a reload (seven days on this device).
      await notice.locator('[data-home-dismiss]').click();
      await expect(notice).toHaveCount(0);
      await page.reload();
      await expect(cards).toHaveCount(5, { timeout: 15_000 });
      await expect(page.locator('[data-home-notice]')).toHaveCount(0);
    });

    test('signed in on Free: account designs in time order, where each is saved, Back up now and the storage line', async ({ page }) => {
      await signedIn(page, 'free');
      const calls = await fakeCloud(page, [
        { id: 'prj_spring', name: 'Spring sale', ago: 3 * HOUR },
        { id: 'prj_menu', name: 'Café menu board', ago: 5 * HOUR },
        { id: 'prj_other', name: 'From the laptop', ago: 3 * HOUR + 30 * 60_000 },
      ]);
      // Spring sale was sent an hour before its last save here; the menu board is up to date; the rest never left.
      await seedDesigns(page, DESIGNS, { prj_spring: 3 * HOUR, prj_menu: 5 * HOUR });
      const cards = page.locator('[data-home-design]');
      await expect(cards).toHaveCount(6, { timeout: 15_000 });
      expect(await cards.evaluateAll((links) => links.map((a) => a.getAttribute('data-home-design')))).toEqual(['prj_spring', 'prj_other', 'prj_menu', 'prj_story', 'prj_launch', 'prj_cover']);
      await expect(page.locator('[data-home-design="prj_spring"] [data-where]')).toHaveText('Latest changes on this device only');
      await expect(page.locator('[data-home-design="prj_menu"] [data-where]')).toHaveText('In your account');
      await expect(page.locator('[data-home-design="prj_other"] [data-where]')).toHaveText('In your account');
      await expect(page.locator('[data-home-design="prj_story"] [data-where]')).toHaveText('On this device only');
      await expect(page.locator('[data-home-placeholder="account"]')).toHaveCount(1);
      await expect(page.locator('[data-home-storage]')).toHaveText('Stored in your account: 297.5 MB of 1 GB');
      await expect(page.locator('[data-home-for-you], [data-home-shared]')).toHaveCount(0);
      await expect(page.locator('.lp-links a')).toHaveText(['Upgrade']);
      await expect(page.locator('[data-site-brand]')).toHaveAttribute('href', '#main');
      const notice = page.locator('[data-home-notice="back-up"]');
      await expect(notice).toContainText('4 designs are only on this device.');
      await noSidewaysScroll(page);
      await shot(page, `home-free-${where}`);
      await notice.locator('[data-home-back-up]').click();
      await expect(notice.locator('[data-home-backup-status]')).toHaveText('4 designs backed up to your account.', { timeout: 15_000 });
      expect([...calls.saved].sort()).toEqual(['prj_cover', 'prj_launch', 'prj_spring', 'prj_story']);
    });

    test('a team member: For you, Shared with your team, never marking anything read by looking', async ({ page }) => {
      await signedIn(page, 'team');
      const calls = await fakeCloud(page, [{ id: 'prj_spring', name: 'Spring sale', ago: 2 * HOUR }, { id: 'prj_menu', name: 'Café menu board', ago: 5 * HOUR }]);
      await fakeTeam(page, calls);
      await seedDesigns(page, DESIGNS.slice(0, 4), { prj_spring: 2 * HOUR, prj_menu: 5 * HOUR, prj_story: DAY + HOUR, prj_launch: 4 * DAY });
      const feed = page.locator('[data-home-for-you-item]');
      await expect(feed).toHaveCount(3, { timeout: 15_000 });
      // Mentions first, newest first; then comments on your designs.
      expect(await feed.evaluateAll((rows) => rows.map((r) => r.getAttribute('data-home-for-you-item')))).toEqual(['comment-mention', 'message-mention', 'comment-on-yours']);
      await expect(feed.first().locator('[data-home-open-item]')).toHaveAttribute('href', '/studio?design=m1.prj_board&comment=c-m1');
      await expect(feed.nth(1).locator('[data-home-open-item]')).toHaveAttribute('href', '/inbox?c=c-team');
      await expect(page.locator('[data-home-inbox-link]')).toHaveText('See all in Inbox (3)');
      const shared = page.locator('[data-home-team-design]');
      await expect(shared).toHaveCount(3);
      await expect(shared.first()).toHaveAccessibleName('Spring sale');
      await expect(shared.first()).toContainText('Shared by you');
      await expect(page.locator('[data-home-team-design="m1.prj_board"]')).toContainText('2 open threads');
      await expect(page.locator('[data-home-team-design="m1.prj_board"] [data-home-unread-dot]')).toHaveCount(1);
      await expect(page.locator('[data-home-design="prj_spring"] [data-where]')).toHaveText('Shared with your team');
      await expect(page.locator('[data-home-invite]')).toHaveAttribute('href', '/team/invitations');
      await noSidewaysScroll(page);
      await shot(page, `home-team-${where}`);
      // The site's dark theme, for the review pictures.
      await page.evaluate(() => { localStorage.setItem('ms.theme', 'dark'); });
      await page.emulateMedia({ colorScheme: 'dark' });
      await page.reload();
      await expect(feed).toHaveCount(3, { timeout: 15_000 });
      await shot(page, `home-team-${where}-dark`);
      expect(calls.readAll).toBe(0);
      expect(calls.readOne).toEqual([]);
      // Mark as read: that one item only.
      await feed.first().locator('[data-home-mark-read]').click();
      await expect(feed).toHaveCount(2);
      expect(calls.readOne).toEqual([{ kind: 'comment-mention', id: 'c-m1' }]);
      await expect(page.locator('[data-home-status]')).toHaveText('Marked as read.');
      // By me: only what Grace shared, remembered on this device.
      await page.locator('[data-home-shared-filter="me"]').click();
      await expect(shared).toHaveCount(1);
      await page.reload();
      await expect(page.locator('[data-home-shared-filter="me"]')).toHaveAttribute('aria-pressed', 'true', { timeout: 15_000 });
      expect(calls.readAll).toBe(0);
    });

    test('empty: one clear way to create the first design', async ({ page }) => {
      await page.goto('/home');
      await expect(page.getByRole('heading', { level: 2, name: 'Create your first design' })).toBeVisible({ timeout: 15_000 });
      await expect(page.locator('[data-home-new="image"]')).toHaveAttribute('href', '/studio?new=image');
      await expect(page.locator('[data-home-new="video"]')).toHaveAttribute('href', '/studio?new=video');
      await expect(page.locator('[data-home-continue], [data-home-notice]')).toHaveCount(0);
      await noSidewaysScroll(page);
      await shot(page, `home-empty-${where}`);
    });
  });
}

test.describe('Home’s addresses', () => {
  test('a signed-in visit to / opens Home', async ({ page }) => {
    await signedIn(page, 'free');
    await fakeCloud(page, []);
    await page.goto('/');
    await expect(page).toHaveURL(/\/home$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toHaveCount(1, { timeout: 15_000 });
  });

  test('works at 320 pixels wide in one column', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await seedDesigns(page, DESIGNS);
    await expect(page.locator('[data-home-design]')).toHaveCount(5, { timeout: 15_000 });
    await noSidewaysScroll(page);
  });
});
