import { expect, test, type Page } from '@playwright/test';
import { SIGNED_OUT_STORAGE, seededState } from '../support/storage';
import { DAY, DESIGNS, HOUR, fakeCloud, fakeTeam, noSidewaysScroll, seedDesigns, signedIn } from '../support/home';

/**
 * Home, `/home` (D-213, D-216, D-229), inside the app shell: signed out with designs on this device (the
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

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS === undefined) return;
  // The skeletons settle and the fonts are in before the picture is taken.
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

for (const [where, viewport] of [['computer', DESKTOP], ['phone', PHONE]] as const) {
  test.describe(`Home on a ${where}`, () => {
    test.use({ viewport, deviceScaleFactor: 2 });

    test('signed out with designs: listed, "On this device only", and the sign-in notice', async ({ page }) => {
      await seedDesigns(page, DESIGNS);
      const cards = page.locator('[data-home-design]');
      await expect(cards).toHaveCount(5, { timeout: 15_000 });
      // Newest first, each one link named by the design, into the studio by its address.
      await expect(cards.first()).toHaveAccessibleName(/^Spring sale edited 2 h ago/);
      await expect(cards.first()).toHaveAttribute('href', '/studio?project=prj_spring');
      await expect(cards.first()).toContainText('edited 2 h ago');
      await expect(cards.first().locator('[data-where]')).toHaveText('On this device only');
      await expect(page.locator('[data-home-placeholder="motionAd"]').first()).toContainText('Video · 16:9');
      const notice = page.locator('[data-home-notice="sign-in"]');
      await expect(notice).toContainText('Your designs are saved only in this browser. Sign in to keep them safe in your account.');
      await expect(notice.locator('[data-home-sign-in]')).toBeVisible();
      await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toHaveCount(1);
      await expect(page.locator('[data-home-for-you], [data-home-shared], [data-home-storage]')).toHaveCount(0);
      // The shell: Home is this page, and Create is one press away (the sidebar on a computer, the tab bar on a phone).
      await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page');
      await expect(page.locator('[data-shell-top] [data-sign-in]')).toBeVisible();
      await noSidewaysScroll(page);
      await shot(page, `home-signed-out-${where}`);
      if (viewport === DESKTOP) {
        await page.locator('[data-home-create-button]').click();
        // Video first (D-234).
        await expect(page.locator('[data-home-create-menu] a').first()).toHaveAttribute('href', '/studio?new=video');
        await page.keyboard.press('Escape');
        await expect(page.locator('[data-home-create-menu]')).toBeHidden();
        await expect(page.locator('[data-home-create-button]')).toBeFocused();
      } else {
        await page.locator('[data-shell-tab="create"]').click();
        await expect(page.getByRole('dialog', { name: 'Create' }).getByRole('link', { name: 'New image' })).toHaveAttribute('href', '/studio?new=image');
        await page.keyboard.press('Escape');
        await expect(page.getByRole('dialog', { name: 'Create' })).toHaveCount(0);
      }
      // Put away: gone, and still gone after a reload (seven days on this device).
      await notice.locator('[data-home-dismiss]').click();
      await expect(notice).toHaveCount(0);
      await page.reload();
      await expect(cards).toHaveCount(5, { timeout: 15_000 });
      await expect(page.locator('[data-home-notice]')).toHaveCount(0);
    });

    test('a design moves to the Bin from its card, and Undo brings it back (D-234)', async ({ page }) => {
      await seedDesigns(page, DESIGNS);
      const cards = page.locator('[data-home-design]');
      await expect(cards).toHaveCount(5, { timeout: 15_000 });
      const more = page.getByRole('button', { name: 'More for Café menu board' });
      await more.click();
      const menu = page.getByRole('menu', { name: 'Café menu board' });
      await expect(menu.getByRole('menuitem', { name: 'Open' })).toHaveAttribute('href', '/studio?project=prj_menu');
      await expect(menu.getByRole('menuitem').first()).toBeFocused();
      await shot(page, `home-card-menu-${where}`);
      await menu.getByRole('menuitem', { name: 'Move to Bin' }).click();
      const notice = page.locator('[data-home-bin-notice]');
      await expect(notice).toContainText('Moved “Café menu board” to the Bin.');
      await expect(cards).toHaveCount(4);
      await expect(page.locator('[data-home-design][href="/studio?project=prj_menu"]')).toHaveCount(0);
      await shot(page, `home-moved-to-bin-${where}`);
      await notice.locator('[data-home-bin-undo]').click();
      await expect(page.locator('[data-home-bin-notice]')).toContainText('“Café menu board” is back.');
      await expect(cards).toHaveCount(5);
      // Escape closes the menu and gives focus back to its button.
      await more.click();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('menu', { name: 'Café menu board' })).toHaveCount(0);
      await expect(more).toBeFocused();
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
      // The storage meter and Upgrade are in the sidebar's foot (the You sheet holds the plans on a phone).
      await expect(page.locator('[data-home-storage]')).toHaveText('312.0 MB of 1 GB');
      await expect(page.locator('[data-home-for-you], [data-home-shared]')).toHaveCount(0);
      await expect(page.locator('[data-shell-upgrade]')).toHaveAttribute('href', '/pricing');
      await expect(page.locator('[data-site-brand]')).toHaveAttribute('href', '/home');
      await expect(page.locator('[data-home-chip]')).toHaveText(['All', 'Starred', 'Images', 'Videos']);
      // Videos: only the videos this device knows; See all opens the library at Videos.
      await page.locator('[data-home-chip="videos"]').click();
      await expect(page.locator('[data-home-chip="videos"]')).toHaveAttribute('aria-pressed', 'true');
      expect(await cards.evaluateAll((links) => links.map((a) => a.getAttribute('data-home-design')))).toEqual(['prj_menu', 'prj_launch']);
      await expect(page.locator('[data-home-see-all]')).toHaveAttribute('href', '/designs?kind=video');
      await page.locator('[data-home-chip="all"]').click();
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
      await expect(page.locator('[data-home-inbox-link]')).toHaveText('Open Inbox');
      await expect(page.locator('[data-home-shared-item]')).toHaveCount(3);
      // Shared with team: the team's designs, as cards.
      await page.locator('[data-home-chip="shared"]').click();
      const shared = page.locator('[data-home-team-design]');
      await expect(shared).toHaveCount(3);
      await expect(page.locator('[data-home-see-all]')).toHaveAttribute('href', '/designs?view=shared');
      await expect(shared.first()).toHaveAccessibleName(/^Spring sale Shared by you/);
      await expect(shared.first()).toContainText('Shared by you');
      await expect(page.locator('[data-home-team-design="m1.prj_board"]')).toContainText('2 open threads');
      await expect(page.locator('[data-home-team-design="m1.prj_board"] [data-home-unread-dot]')).toHaveCount(1);
      await page.locator('[data-home-chip="all"]').click();
      await expect(page.locator('[data-home-design="prj_spring"] [data-where]')).toHaveText('Shared with your team');
      await expect(page.locator('[data-home-invite]')).toHaveAttribute('href', '/team/invitations');
      // A phone: the side column gives way to a strip to the Inbox.
      if (viewport === PHONE) await expect(page.locator('[data-home-strip]')).toHaveText(/3 new mentions and comments/);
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
      if (viewport === DESKTOP) {
        // Mark as read: that one item only.
        await feed.first().locator('[data-home-mark-read]').click();
        await expect(feed).toHaveCount(2);
        expect(calls.readOne).toEqual([{ kind: 'comment-mention', id: 'c-m1' }]);
        await expect(page.locator('[data-home-status]')).toHaveText('Marked as read.');
      }
      expect(calls.readAll).toBe(0);
    });

    test('empty: one clear way to create the first design', async ({ page }) => {
      await page.goto('/home');
      await expect(page.getByRole('heading', { level: 2, name: 'Create your first design' })).toBeVisible({ timeout: 15_000 });
      await expect(page.locator('[data-home-new="image"]')).toHaveAttribute('href', '/studio?new=image');
      await expect(page.locator('[data-home-new="video"]')).toHaveAttribute('href', '/studio?new=video');
      await expect(page.locator('[data-home-continue], [data-home-notice]')).toHaveCount(0);
      await expect(page.locator('[data-home-welcome]')).toBeVisible();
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
