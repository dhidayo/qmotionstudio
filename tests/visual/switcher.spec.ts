import { expect, test, type Page, type Route } from '@playwright/test';
import { SIGNED_IN, SIGNED_OUT_STORAGE, seededState } from '../support/storage';

/**
 * The quick switcher (D-222): Ctrl+K (⌘K on a Mac) in the studio and on
 * Home, from the keyboard alone. A combobox with its list: the arrows, Home
 * and End move, Enter opens, Escape closes, and focus goes back to where it
 * was. In the studio a design opens in place, the one left saved first; on
 * Home it opens in the studio by its address. Every address is an
 * example.test one, and the API is a stand-in answered here.
 */

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const dialog = (page: Page) => page.getByRole('dialog', { name: 'Find a design' });
const box = (page: Page) => dialog(page).getByRole('combobox', { name: 'Find a design, or something to do' });
const options = (page: Page) => dialog(page).getByRole('option');

/** The option the box names as the one in hand. */
async function active(page: Page): Promise<string> {
  const id = await box(page).getAttribute('aria-activedescendant');
  expect(id).not.toBeNull();
  return (await page.locator(`[id="${id ?? ''}"]`).getAttribute('data-switcher-option')) ?? '';
}

function json(route: Route, body: unknown): Promise<void> {
  return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Cache-Control': 'no-store' }, body: JSON.stringify(body) });
}

test.describe('in the studio', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  async function rename(page: Page, name: string): Promise<void> {
    await page.locator('[data-project-title]').click();
    await page.getByRole('textbox', { name: 'Rename design' }).fill(name);
    await page.keyboard.press('Enter');
    await expect(page.locator('[data-project-title]')).toHaveText(name);
  }

  test('finds a design and opens it in place, from the keyboard alone', async ({ page }) => {
    // A whole round trip: two designs made, then each found and opened.
    test.slow();
    await page.goto('/studio');
    await page.waitForSelector('canvas');
    await page.waitForTimeout(2_000);
    await rename(page, 'Autumn poster');

    // Ctrl+K, then New video by its words: a second design, the first saved.
    await page.keyboard.press('ControlOrMeta+k');
    await expect(dialog(page)).toBeVisible();
    await expect(box(page)).toBeFocused();
    await expect(box(page)).toHaveAttribute('aria-expanded', 'true');
    await box(page).fill('new video');
    expect(await active(page)).toBe('new-video');
    await page.keyboard.press('Enter');
    await expect(dialog(page)).toHaveCount(0);
    await expect(page.locator('[data-toast]')).toContainText('New video');
    await rename(page, 'Winter reel');

    // With nothing typed: the design worked on before this one comes first, the open one is left out.
    await page.locator('[data-app-menu]').focus();
    await page.keyboard.press('ControlOrMeta+k');
    await expect(box(page)).toBeFocused();
    await expect(dialog(page).locator('[data-switcher-group="designs"]')).toContainText('Recent designs');
    await expect(dialog(page).locator('[data-switcher-kind="design"]').first()).toHaveAttribute('data-switcher-option', 'Autumn poster');
    await expect(dialog(page).locator('[data-switcher-option="Winter reel"]')).toHaveCount(0);
    expect(await active(page)).toBe('Autumn poster');

    // The arrows go round; End and Home go to the last and the first.
    await page.keyboard.press('ArrowUp');
    const last = await options(page).last().getAttribute('data-switcher-option');
    expect(await active(page)).toBe(last);
    await page.keyboard.press('Home');
    expect(await active(page)).toBe('Autumn poster');
    await page.keyboard.press('End');
    expect(await active(page)).toBe(last);
    await page.keyboard.press('ArrowDown');
    expect(await active(page)).toBe('Autumn poster');
    await expect(options(page).first()).toHaveAttribute('aria-selected', 'true');

    // Escape closes, and focus goes back where it was.
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toHaveCount(0);
    await expect(page.locator('[data-app-menu]')).toBeFocused();

    // Typed: the open design is found by name too, said to be open now.
    await page.keyboard.press('ControlOrMeta+k');
    await box(page).fill('winter');
    await expect(dialog(page).locator('[data-switcher-option="Winter reel"]')).toContainText('Open now');
    await box(page).fill('autmn');
    await expect(dialog(page).locator('[data-switcher-kind="design"]')).toHaveCount(1);
    await expect(dialog(page).getByRole('status')).toHaveText('1 design');
    await page.keyboard.press('Enter');
    await expect(dialog(page)).toHaveCount(0);
    await expect(page.locator('[data-project-title]')).toHaveText('Autumn poster');
    await expect(page.locator('[data-toast]')).toContainText('Opened “Autumn poster”');

    // The one left was saved: it is there to go back to.
    await page.keyboard.press('ControlOrMeta+k');
    await expect(dialog(page).locator('[data-switcher-kind="design"]').first()).toHaveAttribute('data-switcher-option', 'Winter reel');
    await box(page).fill('nothing like it');
    await expect(dialog(page).locator('[data-switcher-empty]')).toContainText('Nothing matches “nothing like it”');
    // The keys close it as they opened it.
    await page.keyboard.press('ControlOrMeta+k');
    await expect(dialog(page)).toHaveCount(0);
  });

  test('works while typing in a field, and Manage designs keeps renaming, copying and moving to the Bin', async ({ page }) => {
    await page.goto('/studio');
    await page.waitForSelector('canvas');
    await page.waitForTimeout(2_000);
    await page.locator('[data-project-title]').click();
    await page.getByRole('textbox', { name: 'Rename design' }).focus();
    await page.keyboard.press('ControlOrMeta+k');
    await expect(dialog(page)).toBeVisible();
    await box(page).fill('manage');
    await page.keyboard.press('Enter');
    const manage = page.getByRole('dialog', { name: 'Manage designs' });
    await expect(manage).toBeVisible();
    await expect(manage.getByLabel('Design name')).toBeVisible();
    await expect(manage.getByRole('button', { name: /^Make a copy of/ })).toBeVisible();
    await expect(manage.getByRole('button', { name: /^Move .* to the Bin$/ })).toBeVisible();
    // Deleting for good is the Bin's alone (D-220).
    await expect(manage.getByRole('button', { name: /^Delete / })).toHaveCount(0);
    // Ctrl+K leaves another window be.
    await page.keyboard.press('ControlOrMeta+k');
    await expect(dialog(page)).toHaveCount(0);
    // Its way to open a design is the switcher.
    await manage.locator('[data-manage-find]').click();
    await expect(manage).toHaveCount(0);
    await expect(box(page)).toBeFocused();
  });

  test('the menu opens it, and the shortcuts list says its keys', async ({ page }) => {
    await page.goto('/studio');
    await page.waitForSelector('canvas');
    await page.locator('[data-app-menu]').click();
    await page.getByRole('menuitem', { name: /^Find a design/ }).click();
    await expect(box(page)).toBeFocused();
    // Every action is there with nothing typed.
    for (const key of ['new-image', 'new-video', 'open-file', 'manage', 'all-designs', 'home']) {
      await expect(dialog(page).locator(`[data-switcher-option="${key}"]`)).toHaveCount(1);
    }
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toHaveCount(0);
    // The app shell's Search designs opens it by an event, without importing it.
    await page.evaluate(() => { window.dispatchEvent(new CustomEvent('stovida:open-switcher')); });
    await expect(box(page)).toBeFocused();
    await page.keyboard.press('Escape');
    await page.keyboard.press('?');
    await expect(page.locator('[data-help-window]')).toContainText(/(Ctrl\+K|⌘K)\s*Find a design, or start one/);
  });
});

test.describe('on Home', () => {
  test.use({ storageState: async ({ baseURL }, use) => { await use(seededState(SIGNED_OUT_STORAGE, baseURL ?? '')); } });
  test.use({ viewport: { width: 1280, height: 800 } });

  const DESIGNS = [
    { id: 'prj_spring', name: 'Spring sale', ago: 2 * HOUR },
    { id: 'prj_menu', name: 'Café menu board', ago: 5 * HOUR },
    { id: 'prj_story', name: 'Weekend story', ago: DAY + HOUR },
  ] as const;

  async function seed(page: Page): Promise<void> {
    await page.goto('/home');
    await page.evaluate(async (designs) => {
      const now = Date.now();
      await new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('motion-studio-projects');
        request.onupgradeneeded = () => { request.result.createObjectStore('projects'); };
        request.onerror = () => { reject(request.error ?? new Error('open')); };
        request.onsuccess = () => {
          const tx = request.result.transaction('projects', 'readwrite');
          for (const d of designs) {
            tx.objectStore('projects').put({
              schemaVersion: 1,
              savedAt: now - d.ago,
              project: { id: d.id, name: d.name, mode: 'showcase', aspect: '1:1', scenes: [{ inputs: { photos: [], logo: { mediaId: null }, look: {} } }], overlays: [], audio: [], brand: { logo: null }, createdAt: now - d.ago - 86_400_000, updatedAt: now - d.ago },
            }, d.id);
          }
          tx.oncomplete = () => { request.result.close(); resolve(); };
          tx.onerror = () => { reject(tx.error ?? new Error('write')); };
        };
      });
    }, DESIGNS);
    await page.reload();
    await expect(page.locator('[data-home-design]')).toHaveCount(3, { timeout: 15_000 });
  }

  test('Ctrl+K finds a design and opens it in the studio by its address', async ({ page }) => {
    await seed(page);
    await page.keyboard.press('ControlOrMeta+k');
    await expect(box(page)).toBeFocused();
    // Most recent first, as Home lists them.
    await expect(dialog(page).locator('[data-switcher-kind="design"]')).toHaveText([/Spring sale/, /Café menu board/, /Weekend story/]);
    // On Home, Home is not offered; the studio's Manage designs is not either.
    await expect(dialog(page).locator('[data-switcher-option="home"]')).toHaveCount(0);
    await expect(dialog(page).locator('[data-switcher-option="manage"]')).toHaveCount(0);
    await expect(dialog(page).locator('[data-switcher-option="all-designs"]')).toHaveCount(1);
    await page.keyboard.press('ArrowDown');
    expect(await active(page)).toBe('Café menu board');
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toHaveCount(0);

    // Accents are not needed to find it.
    await page.keyboard.press('ControlOrMeta+k');
    await box(page).fill('cafe');
    expect(await active(page)).toBe('Café menu board');
    await page.keyboard.press('Enter');
    await page.waitForURL(/\/studio\?project=prj_menu$/);
  });

  test('the top bar’s Search designs opens it once, and focus comes back to the button', async ({ page }) => {
    await seed(page);
    const button = page.locator('[data-shell-search]');
    await expect(button).toHaveAccessibleName(/Search designs/);
    await button.click();
    await expect(box(page)).toBeFocused();
    await box(page).fill('new image');
    await page.keyboard.press('Escape');
    await expect(button).toBeFocused();

    // The app shell's Search designs opens it by an event too (D-222).
    await page.evaluate(() => { window.dispatchEvent(new CustomEvent('stovida:open-switcher')); });
    await expect(box(page)).toBeFocused();
    await expect(page.locator('[data-switcher]')).toHaveCount(1);
  });

  test('a team member: one list of shared designs, the same as Home’s, opened by address', async ({ page }) => {
    const now = Date.now();
    await page.addInitScript((mark) => { localStorage.setItem(mark.name, mark.value); }, SIGNED_IN);
    await page.route('**/api/auth/get-session', (route) => json(route, {
      session: { id: 's1', expiresAt: new Date(now + 30 * DAY).toISOString() },
      user: { id: 'u1', email: 'grace@acme.example.test', name: 'Grace Example', plan: 'team', planEndsAt: new Date(now + 30 * DAY).toISOString(), planSeats: 6, role: 'user', image: null },
    }));
    await page.route('**/api/cloud/usage', (route) => json(route, { usedBytes: 1, limitBytes: 50_000_000_000, canUpload: true, canRead: true, versionsKept: 10 }));
    await page.route('**/api/cloud/projects', (route) => json(route, { projects: [{ id: 'prj_cloud', name: 'Brochure in the account', updatedAt: now - HOUR, size: 1000, currentVersion: 1 }] }));
    await page.route('**/api/team', (route) => json(route, { context: { ownerId: 'u1', role: 'owner', active: true, endsAt: now + 30 * DAY }, team: null, membership: null, domainSetup: null }));
    await page.route('**/api/cloud/team', (route) => json(route, {
      team: { ownerId: 'u1', role: 'owner', active: true, endsAt: now + 30 * DAY },
      designs: [
        { ownerId: 'm1', ownerName: 'Ada Example', projectId: 'prj_board', name: 'Menu board v2', updatedAt: now - 3 * HOUR, currentVersion: 4, sharedAt: now - 3 * DAY, openThreads: 2, unread: 1 },
        { ownerId: 'm2', ownerName: 'Alan Example', projectId: 'prj_poster', name: 'Summer poster', updatedAt: now - 2 * DAY, currentVersion: 1, sharedAt: now - 2 * DAY, openThreads: 0, unread: 0 },
      ],
    }));
    await page.route('**/api/team/messages/unread', (route) => json(route, { total: 0, messages: 0, mentions: 0 }));
    await page.route('**/api/team/messages/inbox', (route) => json(route, { unread: 0, items: [] }));
    await page.goto('/home');
    // Home's dashboard (D-229) shows the team's designs as cards under its "Shared with team" chip.
    await page.locator('[data-home-chip="shared"]').click();
    await expect(page.locator('[data-home-team-design]')).toHaveCount(2, { timeout: 15_000 });

    await page.keyboard.press('ControlOrMeta+k');
    const shared = dialog(page).locator('[data-switcher-group="shared"]');
    await expect(shared).toContainText('Shared with your team');
    await expect(shared.getByRole('option')).toHaveText([/Menu board v2.*Shared by Ada Example/, /Summer poster.*Shared by Alan Example/]);
    // Only one window draws it, though Home and the account button both can.
    await expect(page.locator('[data-switcher]')).toHaveCount(1);
    // The account's own design, and the Inbox, for a team.
    await expect(dialog(page).locator('[data-switcher-option="Brochure in the account"]')).toContainText('In your account');
    await expect(dialog(page).locator('[data-switcher-option="inbox"]')).toHaveCount(1);
    // Found by who shared it.
    await box(page).fill('alan');
    expect(await active(page)).toBe('Summer poster');
    await page.keyboard.press('Enter');
    await page.waitForURL(/\/studio\?design=m2\.prj_poster$/);
  });
});
