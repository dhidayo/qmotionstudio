import { expect, test, type Page, type Route } from '@playwright/test';
import { SIGNED_IN, SIGNED_OUT_STORAGE, seededState } from '../support/storage';

/**
 * The library at `/designs` (D-219): every design, searched as the person
 * types, sorted and filtered together with every choice in the address, a
 * card menu that renames, copies, stars and moves a design to the Bin
 * without opening it, stars on the device signed out and in the account
 * signed in, and a thousand designs that stay quick.
 */

// Signed out unless a test signs in (as Home's tests do).
test.use({ storageState: async ({ baseURL }, use) => { await use(seededState(SIGNED_OUT_STORAGE, baseURL ?? '')); } });

const DESKTOP = { width: 1280, height: 800 };
const PHONE = { width: 390, height: 844 };
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

function json(route: Route, body: unknown, status = 200): Promise<void> {
  return route.fulfill({ status, contentType: 'application/json', headers: { 'Cache-Control': 'no-store' }, body: JSON.stringify(body) });
}

type Seed = { readonly id: string; readonly name: string; readonly mode: 'showcase' | 'motionAd'; readonly aspect: string; readonly ago: number };

/** Writes designs into IndexedDB the way the studio does (the document and its summary, D-214), then reloads. */
async function seedDesigns(page: Page, designs: readonly Seed[]): Promise<void> {
  await page.goto('/designs');
  await page.evaluate(async (designs) => {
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
    const createdAt = (d: { ago: number }): number => now - d.ago - 86_400_000;
    await put('motion-studio-projects', 'projects', designs.map((d) => [d.id, {
      schemaVersion: 1,
      savedAt: now - d.ago,
      project: { id: d.id, name: d.name, mode: d.mode, aspect: d.aspect, scenes: [{ inputs: { photos: [], logo: { mediaId: null }, look: {} } }], overlays: [], audio: [], brand: { logo: null }, createdAt: createdAt(d), updatedAt: now - d.ago },
    }] as const));
    await put('motion-studio-summaries', 'summaries', designs.map((d) => [d.id, {
      id: d.id, name: d.name, mode: d.mode, aspect: d.aspect, scenes: 1, createdAt: createdAt(d), savedAt: now - d.ago,
    }] as const));
  }, designs);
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
  await page.route('**/api/cloud/usage', (route) => json(route, { usedBytes: 312_000_000, limitBytes: 1_000_000_000, canUpload: true, canRead: true, versionsKept: 10 }));
}

type Calls = { readonly stars: string[]; readonly carried: unknown[] };

async function fakeCloud(page: Page, projects: readonly { id: string; name: string; ago: number; starredAt?: number | null }[]): Promise<Calls> {
  const calls: Calls = { stars: [], carried: [] };
  await page.route('**/api/cloud/projects', (route) => json(route, {
    projects: projects.map((p) => ({ id: p.id, name: p.name, updatedAt: Date.now() - p.ago, size: 1000, currentVersion: 1, starredAt: p.starredAt ?? null })),
  }));
  await page.route('**/api/cloud/projects/*/star', (route) => {
    const id = new URL(route.request().url()).pathname.split('/').at(-2) ?? '';
    calls.stars.push(`${route.request().method()} ${id}`);
    return json(route, { ok: true, starred: route.request().method() === 'POST' });
  });
  await page.route('**/api/cloud/stars', (route) => { calls.carried.push(route.request().postDataJSON()); return json(route, { ok: true, starred: 1 }); });
  await page.route('**/api/cloud/projects/*', (route) => json(route, { version: 2 }));
  return calls;
}

async function noSidewaysScroll(page: Page): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
}

const cards = (page: Page) => page.locator('[data-library-card]');
const card = (page: Page, name: string) => page.locator(`[data-library-name="${name}"]`);

async function openMenu(page: Page, name: string) {
  await page.getByRole('button', { name: `More for ${name}` }).click();
  const menu = page.getByRole('menu', { name });
  await expect(menu).toBeVisible();
  return menu;
}

test.describe('the library on a computer', () => {
  test.use({ viewport: DESKTOP });

  test('lists this device’s designs signed out, and narrows them as the person types', async ({ page }) => {
    await seedDesigns(page, DESIGNS);
    await expect(page).toHaveTitle(/^Designs · /);
    await expect(page.getByRole('heading', { level: 1, name: 'Designs' })).toBeVisible();
    await expect(cards(page)).toHaveCount(5, { timeout: 15_000 });
    // Newest edit first, each a link named by the design into the studio.
    await expect(cards(page).first().getByRole('link', { name: 'Spring sale', exact: true })).toHaveAttribute('href', '/studio?project=prj_spring');
    await expect(page.locator('[data-library-count]')).toHaveText('5 designs');

    const search = page.getByRole('searchbox', { name: 'Search designs' });
    await search.pressSequentially('cafe');
    await expect(cards(page)).toHaveCount(1);
    await expect(card(page, 'Café menu board')).toBeVisible();
    await expect(page).toHaveURL(/\/designs\?q=cafe$/);
    await search.fill('nothing like it');
    await expect(page.locator('[data-library-empty="search"]')).toContainText('No designs match “nothing like it”');
    await page.locator('[data-library-clear]').click();
    await expect(cards(page)).toHaveCount(5);
    await expect(page).toHaveURL(/\/designs$/);
  });

  test('sorts and filters together, in the address, and Back goes to the list as it was', async ({ page }) => {
    await seedDesigns(page, DESIGNS);
    await expect(cards(page)).toHaveCount(5, { timeout: 15_000 });
    await page.getByLabel('Sort by').selectOption('name');
    await expect(cards(page).locator('.lib-name')).toHaveText(['Café menu board', 'Launch teaser', 'Podcast cover', 'Spring sale', 'Weekend story']);
    await page.getByLabel('Kind').selectOption('video');
    await expect(cards(page).locator('.lib-name')).toHaveText(['Café menu board', 'Launch teaser']);
    await page.getByLabel('Shape').selectOption('9:16');
    await expect(cards(page).locator('.lib-name')).toHaveText(['Launch teaser']);
    await expect(page).toHaveURL(/\/designs\?sort=name&kind=video&shape=9x16$/);
    await page.locator('[data-library-layout="list"]').click();
    await expect(page.locator('ul.lib-list [data-library-card]')).toHaveCount(1);

    await page.goBack();
    await expect(page).toHaveURL(/\/designs\?sort=name&kind=video&shape=9x16$/);
    await page.goBack();
    await expect(cards(page).locator('.lib-name')).toHaveText(['Café menu board', 'Launch teaser']);
    await expect(page.getByLabel('Shape')).toHaveValue('any');

    // A link with the choices opens the list the same way.
    await page.goto('/designs?kind=image&sort=name');
    await expect(cards(page).locator('.lib-name')).toHaveText(['Podcast cover', 'Spring sale', 'Weekend story'], { timeout: 15_000 });
  });

  test('stars a design from its menu with the keyboard, kept on this device signed out', async ({ page }) => {
    await seedDesigns(page, DESIGNS);
    await expect(cards(page)).toHaveCount(5, { timeout: 15_000 });
    const button = page.getByRole('button', { name: 'More for Weekend story' });
    await button.focus();
    await page.keyboard.press('Enter');
    const menu = page.getByRole('menu', { name: 'Weekend story' });
    await expect(menu.getByRole('menuitem', { name: 'Open' })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await expect(menu.getByRole('menuitem', { name: 'Star' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(menu).toHaveCount(0);
    await expect(button).toBeFocused();
    await expect(page.locator('[data-library-status]')).toHaveText('Starred “Weekend story”.');
    await expect(card(page, 'Weekend story').locator('[data-library-starred]')).toBeVisible();

    await page.locator('[data-library-view-link="starred"]').click();
    await expect(page).toHaveURL(/\/designs\?view=starred$/);
    await expect(cards(page)).toHaveCount(1);
    await page.reload();
    await expect(cards(page)).toHaveCount(1, { timeout: 15_000 });
    expect(await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('ms.stars') ?? '{}') as object))).toEqual(['prj_story']);

    // Escape closes a menu and focus goes back.
    await openMenu(page, 'Weekend story');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'More for Weekend story' })).toBeFocused();
  });

  test('renames, copies and moves a design to the Bin without opening it', async ({ page }) => {
    await seedDesigns(page, DESIGNS);
    await expect(cards(page)).toHaveCount(5, { timeout: 15_000 });

    const menu = await openMenu(page, 'Podcast cover');
    await menu.getByRole('menuitem', { name: 'Rename…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Rename design' });
    const field = dialog.getByRole('textbox', { name: 'Name' });
    await expect(field).toBeFocused();
    await field.fill(`  ${'Episode twelve cover '.repeat(6)}`);
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator('[data-library-status]')).toContainText('Renamed to “Episode twelve cover');
    const stored = await page.evaluate(() => new Promise<string>((resolve) => {
      const request = indexedDB.open('motion-studio-projects');
      request.onsuccess = () => {
        const get = request.result.transaction('projects').objectStore('projects').get('prj_cover');
        get.onsuccess = () => { resolve((get.result as { project: { name: string } }).project.name); request.result.close(); };
      };
    }));
    expect(stored.length).toBeLessThanOrEqual(80);
    expect(stored).toBe(stored.trim());
    await expect(card(page, stored)).toBeVisible();

    await (await openMenu(page, 'Spring sale')).getByRole('menuitem', { name: 'Make a copy' }).click();
    await expect(page.locator('[data-library-status]')).toHaveText('Copy saved as “Spring sale copy”.');
    await expect(cards(page)).toHaveCount(6);
    await expect(card(page, 'Spring sale copy')).toBeVisible();

    // Into the Bin at once, with Undo: nothing is deleted from here (D-220).
    await (await openMenu(page, 'Launch teaser')).getByRole('menuitem', { name: 'Move to Bin' }).click();
    await expect(card(page, 'Launch teaser')).toHaveCount(0);
    await expect(cards(page)).toHaveCount(5);
    await expect(page.getByRole('heading', { level: 1, name: 'Designs' })).toBeFocused();
    const notice = page.locator('[data-library-notice]');
    await expect(notice).toContainText('Moved “Launch teaser” to the Bin.');
    await notice.getByRole('button', { name: 'Undo' }).click();
    await expect(card(page, 'Launch teaser')).toBeVisible();
    await expect(cards(page)).toHaveCount(6);
    await expect(page.locator('[data-library-notice]')).toContainText('“Launch teaser” is back where it was.');
  });

  test('the Bin is a view of the library: a binned design waits there, and only there can it be deleted for good', async ({ page }) => {
    await seedDesigns(page, DESIGNS);
    await expect(cards(page)).toHaveCount(5, { timeout: 15_000 });
    await (await openMenu(page, 'Weekend story')).getByRole('menuitem', { name: 'Move to Bin' }).click();
    await expect(cards(page)).toHaveCount(4);
    await page.locator('[data-library-view-link="bin"]').click();
    await expect(page).toHaveURL(/\/designs\?view=bin$/);
    await expect(page.locator('[data-bin-design]')).toContainText('Weekend story');
    await expect(page.getByRole('button', { name: 'Delete Weekend story forever' })).toBeVisible();
    await expect(page.locator('[data-find-help="bin"]')).toBeVisible();
    await page.getByRole('button', { name: 'Restore Weekend story' }).click();
    await expect(page.locator('[data-bin-said]')).toContainText('Restored “Weekend story”.');
    // Restoring a design that was never shared offers nothing more.
    await expect(page.locator('[data-bin-share-again]')).toHaveCount(0);
    await page.locator('[data-library-view-link="all"]').click();
    await expect(cards(page)).toHaveCount(5);
    // Delete forever is the Bin's alone.
    await (await openMenu(page, 'Spring sale')).getByRole('menuitem').last().waitFor();
    await expect(page.getByRole('menuitem', { name: /forever|^Delete/ })).toHaveCount(0);
    await page.keyboard.press('Escape');
  });

  test('Home links here', async ({ page }) => {
    await seedDesigns(page, DESIGNS);
    await page.goto('/home');
    await page.locator('[data-home-see-all]').click();
    await expect(page).toHaveURL(/\/designs$/);
    await expect(cards(page)).toHaveCount(5, { timeout: 15_000 });
  });

  test('signed in: stars kept in the account, and this device’s stars carried there', async ({ page }) => {
    await signedIn(page, 'free');
    const calls = await fakeCloud(page, [
      { id: 'prj_spring', name: 'Spring sale', ago: 2 * HOUR },
      { id: 'prj_story', name: 'Weekend story', ago: DAY, starredAt: Date.now() - DAY },
      { id: 'prj_remote', name: 'Made on the laptop', ago: 3 * HOUR, starredAt: null },
    ]);
    await page.addInitScript(() => { localStorage.setItem('ms.stars', JSON.stringify({ prj_spring: 1, prj_cover: 2 })); });
    await seedDesigns(page, DESIGNS);
    await expect(cards(page)).toHaveCount(6, { timeout: 15_000 });
    await expect(card(page, 'Made on the laptop')).toContainText('In your account');
    // Spring sale's device star went to the account; Podcast cover is not there yet, so its star stays here.
    await expect.poll(() => calls.carried).toEqual([{ ids: ['prj_spring'] }]);
    await expect.poll(() => page.evaluate(() => localStorage.getItem('ms.stars'))).toBe('{"prj_cover":2}');
    await page.locator('[data-library-view-link="starred"]').click();
    await expect(cards(page).locator('.lib-name')).toHaveText(['Spring sale', 'Weekend story', 'Podcast cover']);

    await (await openMenu(page, 'Weekend story')).getByRole('menuitem', { name: 'Remove star' }).click();
    await expect(card(page, 'Weekend story')).toHaveCount(0);
    expect(calls.stars).toEqual(['DELETE prj_story']);
    await page.locator('[data-library-view-link="all"]').click();
    await (await openMenu(page, 'Made on the laptop')).getByRole('menuitem', { name: 'Star' }).click();
    await expect(card(page, 'Made on the laptop').locator('[data-library-starred]')).toBeVisible();
    expect(calls.stars).toEqual(['DELETE prj_story', 'POST prj_remote']);
  });

  test('on a team: Shared with team lists the team’s designs, and Whose narrows All designs', async ({ page }) => {
    await signedIn(page, 'team');
    await fakeCloud(page, [{ id: 'prj_spring', name: 'Spring sale', ago: 2 * HOUR }]);
    const now = Date.now();
    await page.route('**/api/team', (route) => json(route, { context: { ownerId: 'u1', role: 'owner', active: true, endsAt: now + 30 * DAY }, team: null, membership: null, domainSetup: null }));
    await page.route('**/api/team/messages/**', (route) => json(route, { total: 0, messages: 0, mentions: 0, unread: 0, items: [] }));
    await page.route('**/api/cloud/team', (route) => json(route, {
      team: { ownerId: 'u1', role: 'owner', active: true, endsAt: now + 30 * DAY },
      designs: [
        { ownerId: 'm1', ownerName: 'Ada Example', projectId: 'prj_board', name: 'Café menu board v2', updatedAt: now - 3 * HOUR, currentVersion: 4, sharedAt: now - 3 * DAY, openThreads: 2, unread: 1 },
        { ownerId: 'u1', ownerName: 'Grace Example', projectId: 'prj_spring', name: 'Spring sale', updatedAt: now - 2 * HOUR, currentVersion: 3, sharedAt: now - DAY, openThreads: 0, unread: 0 },
      ],
    }));
    await seedDesigns(page, DESIGNS);
    await page.locator('[data-library-view-link="shared"]').click();
    await expect(cards(page).locator('.lib-name')).toHaveText(['Spring sale', 'Café menu board v2'], { timeout: 15_000 });
    await expect(card(page, 'Café menu board v2')).toContainText('Shared by Ada Example');
    await expect(card(page, 'Café menu board v2').getByRole('link', { name: 'Café menu board v2', exact: true })).toHaveAttribute('href', '/studio?design=m1.prj_board');
    // A teammate's design opens from its menu, and nothing in it can be changed from here.
    const theirs = await openMenu(page, 'Café menu board v2');
    await expect(theirs.getByRole('menuitem')).toHaveText(['Open']);
    await page.keyboard.press('Escape');

    await page.locator('[data-library-view-link="all"]').click();
    await page.getByLabel('Whose').selectOption('mine');
    await expect(card(page, 'Café menu board v2')).toHaveCount(0);
    await page.getByRole('searchbox', { name: 'Search designs' }).fill('ada');
    await page.getByLabel('Whose').selectOption('any');
    await expect(cards(page).locator('.lib-name')).toHaveText(['Café menu board v2']);
  });

  test('stays quick with a thousand designs', async ({ page }) => {
    test.setTimeout(120_000);
    const many: Seed[] = Array.from({ length: 1000 }, (_, i) => ({
      id: `prj_${String(i).padStart(4, '0')}`,
      name: `${i % 4 === 0 ? 'Sale' : 'Post'} number ${String(i)}`,
      mode: i % 2 === 0 ? 'showcase' : 'motionAd',
      aspect: ['9:16', '1:1', '4:5', '16:9'][i % 4] ?? '1:1',
      ago: i * 60_000,
    }));
    await seedDesigns(page, many);
    await expect(page.locator('[data-library-count]')).toHaveText('1,000 designs', { timeout: 60_000 });
    const started = Date.now();
    await page.reload();
    await expect(page.locator('[data-library-count]')).toHaveText('1,000 designs', { timeout: 15_000 });
    const opened = Date.now() - started;
    // Drawn a page at a time: far fewer cards than designs.
    expect(await cards(page).count()).toBeLessThan(100);

    const search = page.getByRole('searchbox', { name: 'Search designs' });
    const typed = Date.now();
    await search.pressSequentially('sale 9', { delay: 0 });
    await expect(page.locator('[data-library-count]')).toHaveText('43 designs found');
    const narrowed = Date.now() - typed;
    const sorted = Date.now();
    await page.getByLabel('Sort by').selectOption('name');
    await expect(cards(page).first()).toContainText('Sale number 9');
    const resorted = Date.now() - sorted;
    // Scrolling to the end draws the rest.
    await search.fill('');
    await expect(page.locator('[data-library-count]')).toHaveText('1,000 designs');
    await page.evaluate(() => { window.scrollTo(0, document.body.scrollHeight); });
    await expect.poll(async () => cards(page).count(), { timeout: 15_000 }).toBeGreaterThan(48);
    console.log(`1,000 designs: opened in ${String(opened)} ms, a search in ${String(narrowed)} ms, a new sort in ${String(resorted)} ms`);
    expect(opened).toBeLessThan(5_000);
    expect(narrowed).toBeLessThan(2_000);
    expect(resorted).toBeLessThan(1_500);
  });
});

test.describe('the library on a phone', () => {
  test.use({ viewport: PHONE, deviceScaleFactor: 2 });

  test('fits the screen, and every action is in reach', async ({ page }) => {
    await seedDesigns(page, DESIGNS);
    await expect(cards(page)).toHaveCount(5, { timeout: 15_000 });
    await noSidewaysScroll(page);
    const menu = await openMenu(page, 'Spring sale');
    await expect(menu.getByRole('menuitem')).toHaveText(['Open', 'Rename…', 'Make a copy', 'Star', 'Move to Bin']);
    const box = await menu.boundingBox();
    expect((box?.x ?? -1) >= 0 && (box?.x ?? 0) + (box?.width ?? 0) <= PHONE.width).toBe(true);
    await page.keyboard.press('Escape');
    await page.locator('[data-library-layout="list"]').click();
    await noSidewaysScroll(page);
  });
});
