import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { SIGNED_OUT_STORAGE, seededState } from '../support/storage';
import { DAY, DESIGNS, HOUR, fakeCloud, fakeTeam, noSidewaysScroll, seedDesigns, signedIn, type Seed } from '../support/home';
import { fakeTeamOwner } from '../support/fakeTeam';
import { fakeMessages } from '../support/fakeMessages';
import { BRAND } from '../../src/brand';

/**
 * The app shell (D-229) around the signed-in site pages: on a computer the
 * labelled sidebar (and the rail it folds to, remembered), on a tablet the
 * rail, on a phone the tab bar with its Create and You sheets. Landmarks, the
 * current page, and axe's WCAG 2.2 A and AA rules on Home and the Inbox in
 * both themes. Every address is an example.test one.
 *
 * With SHELL_SHOTS set to a folder, it also saves the review pictures there.
 */

test.use({ storageState: async ({ baseURL }, use) => { await use(seededState(SIGNED_OUT_STORAGE, baseURL ?? '')); } });
test.describe.configure({ timeout: 90_000 });

const COMPUTER = { width: 1280, height: 800 };
const TABLET = { width: 768, height: 1024 };
const PHONE = { width: 390, height: 844 };
const SHOTS = process.env['SHELL_SHOTS'];
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa'];

const MORE: readonly Seed[] = [
  ...DESIGNS,
  { id: 'prj_reel', name: 'Opening hours reel', mode: 'motionAd', aspect: '9:16', ago: 10 * DAY },
  { id: 'prj_card', name: 'Gift card', mode: 'showcase', aspect: '16:9', ago: 12 * DAY },
  { id: 'prj_promo', name: 'Brunch promo', mode: 'motionAd', aspect: '1:1', ago: 14 * DAY },
];

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS === undefined) return;
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `${SHOTS}/dash-shell-${name}.png` });
}

async function teamHome(page: Page): Promise<void> {
  await signedIn(page, 'team');
  const calls = await fakeCloud(page, [{ id: 'prj_spring', name: 'Spring sale', ago: 2 * HOUR }, { id: 'prj_menu', name: 'Café menu board', ago: 5 * HOUR }]);
  await fakeTeam(page, calls);
  await seedDesigns(page, MORE, { prj_spring: 2 * HOUR, prj_menu: 5 * HOUR, prj_story: DAY + HOUR, prj_launch: 4 * DAY });
  await expect(page.locator('[data-home-design]')).toHaveCount(8, { timeout: 15_000 });
  await expect(page.locator('[data-home-for-you-item]').first()).toBeAttached();
}

async function axe(page: Page): Promise<string[]> {
  const { violations } = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  return violations.flatMap((v) => v.nodes.map((node) => `${v.id}: ${node.target.map(String).join(' ')}`));
}

async function dark(page: Page): Promise<void> {
  await page.evaluate(() => { localStorage.setItem('ms.theme', 'dark'); });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
}

test.describe('on a computer', () => {
  test.use({ viewport: COMPUTER, deviceScaleFactor: 2 });

  test('the sidebar: landmarks, the current page, Create, and the rail it folds to', async ({ page }) => {
    await teamHome(page);
    await expect(page.getByRole('banner')).toHaveCount(1);
    await expect(page.getByRole('main')).toHaveCount(1);
    await expect(page.getByRole('contentinfo')).toHaveCount(1);
    const nav = page.getByRole('navigation', { name: 'Main' });
    await expect(nav).toHaveCount(1);
    const links = nav.getByRole('link');
    await expect(links).toHaveCount(4);
    for (const [i, name] of ['Home', 'Designs', /^Inbox ?, 4 unread$/, 'Team'].entries()) await expect(links.nth(i)).toHaveAccessibleName(name);
    await expect(nav.getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('[data-site-brand]')).toHaveAccessibleName(`${BRAND.name}, Home`);
    await expect(page.locator('[data-shell-search]')).toHaveAccessibleName(/Search designs/);
    await expect(page.locator('[data-home-greeting]')).toHaveText(/^Good (morning|afternoon|evening), Grace$/);
    // Everything that matters is above the fold.
    for (const what of ['[data-home-new="video"]', '[data-home-design]:nth-of-type(1)', '[data-home-see-all]', '[data-home-inbox-link]']) {
      const box = await page.locator(what).first().boundingBox();
      expect(box, what).not.toBeNull();
      expect((box?.y ?? 0) + (box?.height ?? 0), what).toBeLessThanOrEqual(COMPUTER.height);
    }
    await noSidewaysScroll(page);
    await shot(page, '1-home-computer-light');

    // The search button hands over to the quick switcher by an event.
    const heard = page.evaluate(() => new Promise<boolean>((resolve) => { window.addEventListener('stovida:open-switcher', () => { resolve(true); }, { once: true }); }));
    await page.locator('[data-shell-search]').click();
    expect(await heard).toBe(true);
    // The shell draws the switcher itself (D-232): one window, once; Escape closes it and focus comes back.
    await expect(page.getByRole('dialog', { name: 'Find a design' })).toBeVisible();
    await expect(page.locator('[data-switcher]')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-switcher]')).toHaveCount(0);
    await expect(page.locator('[data-shell-search]')).toBeFocused();

    // Create, by keyboard: open, Escape closes, focus goes back.
    await page.locator('[data-home-create-button]').focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('[data-home-create-menu]').getByRole('link', { name: 'New video' })).toHaveAttribute('href', '/studio?new=video');
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-home-create-menu]')).toBeHidden();
    await expect(page.locator('[data-home-create-button]')).toBeFocused();

    // Folded to a rail, and still folded after a reload.
    await page.locator('[data-shell-fold]').click();
    await expect(page.locator('[data-shell]')).toHaveAttribute('data-shell-rail', 'true');
    await page.reload();
    await expect(page.locator('[data-shell]')).toHaveAttribute('data-shell-rail', 'true');
    await expect(page.locator('[data-home-design]')).toHaveCount(8, { timeout: 15_000 });
    const rail = await page.locator('[data-shell-side]').boundingBox();
    expect(rail?.width).toBeLessThanOrEqual(80);
    await shot(page, '3-rail-computer');
    await page.locator('[data-shell-fold]').click();
    await expect(page.locator('[data-shell]')).toHaveAttribute('data-shell-rail', 'false');

    await dark(page);
    await expect(page.locator('[data-home-design]')).toHaveCount(8, { timeout: 15_000 });
    await shot(page, '2-home-computer-dark');
  });

  test('Free: Create a team, Upgrade, and an empty Videos chip with its one action', async ({ page }) => {
    await signedIn(page, 'free');
    await fakeCloud(page, []);
    await seedDesigns(page, DESIGNS.filter((d) => d.mode === 'showcase'));
    const nav = page.getByRole('navigation', { name: 'Main' });
    await expect(nav.getByRole('link', { name: 'Create a team' })).toHaveAttribute('href', '/pricing#team');
    await expect(page.locator('[data-shell-upgrade]')).toBeVisible();
    await expect(page.locator('[data-shell-help]')).toHaveAttribute('href', '/help');
    await page.locator('[data-home-chip="videos"]').click();
    const empty = page.locator('[data-home-chip-empty="videos"]');
    await expect(empty).toContainText('No videos yet.');
    await expect(empty.getByRole('link', { name: 'New video' })).toHaveAttribute('href', '/studio?new=video');
    await shot(page, '9-empty-videos');
  });

  for (const theme of ['light', 'dark'] as const) {
    test(`axe on Home and the Inbox, ${theme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme });
      await page.addInitScript((t) => { localStorage.setItem('ms.theme', t); }, theme);
      await teamHome(page);
      expect(await axe(page)).toEqual([]);
      await page.unrouteAll({ behavior: 'ignoreErrors' });
      await fakeTeamOwner(page);
      await fakeMessages(page);
      await page.goto('/inbox?c=c-team');
      await expect(page.locator('[data-conversation="c-team"] [data-message-id]').first()).toBeVisible({ timeout: 15_000 });
      await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: /^Inbox/ })).toHaveAttribute('aria-current', 'page');
      expect(await axe(page)).toEqual([]);
      if (theme === 'light') await shot(page, '7-inbox-computer');
    });
  }

  test('the profile inside the shell', async ({ page }) => {
    await fakeTeamOwner(page);
    await fakeMessages(page);
    await page.goto('/account');
    await expect(page.getByRole('heading', { level: 1, name: 'Your profile' })).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('[data-shell]')).toHaveAttribute('data-shell-page', 'account');
    await expect(page.getByRole('navigation', { name: 'Main' }).locator('[aria-current="page"]')).toHaveCount(0);
    await shot(page, '8-account-computer');
  });
});

test.describe('on a tablet', () => {
  test.use({ viewport: TABLET, deviceScaleFactor: 2 });

  test('the rail only, with short labels', async ({ page }) => {
    await teamHome(page);
    await expect(page.locator('[data-shell]')).toHaveAttribute('data-shell-rail', 'true');
    await expect(page.locator('[data-shell-fold]')).toHaveCount(0);
    const nav = page.getByRole('navigation', { name: 'Main' });
    await expect(nav).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page');
    expect((await page.locator('[data-shell-side]').boundingBox())?.width).toBeLessThanOrEqual(80);
    await noSidewaysScroll(page);
    await shot(page, '4-tablet');
  });
});

test.describe('on a phone', () => {
  test.use({ viewport: PHONE, deviceScaleFactor: 2, hasTouch: true });

  test('the tab bar, the Create sheet and the You sheet', async ({ page }) => {
    await teamHome(page);
    const nav = page.getByRole('navigation', { name: 'Main' });
    await expect(nav).toHaveCount(1);
    await expect(nav.locator('[data-shell-tab]')).toHaveText(['Home', 'Designs', 'Create', /Inbox/, 'You']);
    await expect(nav.getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page');
    for (const tab of await nav.locator('[data-shell-tab]').all()) expect((await tab.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    await expect(page.locator('[data-shell-search]')).toHaveAccessibleName(/Search designs/);
    await expect(page.locator('[data-home-strip]')).toHaveAttribute('href', '/inbox?view=mentions');
    await expect(page.locator('[data-home-design]:visible')).toHaveCount(6);
    await noSidewaysScroll(page);
    await shot(page, '5-phone-home');

    await nav.locator('[data-shell-tab="create"]').click();
    const create = page.getByRole('dialog', { name: 'Create' });
    // Video first (D-234).
    await expect(create.getByRole('link')).toHaveText(['New video', 'New image']);
    await expect(create.getByRole('button', { name: /Open a design file/ })).toBeVisible();
    await shot(page, '6-phone-create-sheet');
    await page.keyboard.press('Escape');
    await expect(create).toHaveCount(0);
    await expect(nav.locator('[data-shell-tab="create"]')).toBeFocused();

    await nav.locator('[data-shell-tab="you"]').click();
    const you = page.getByRole('dialog', { name: 'Your account' });
    await expect(you.getByRole('link', { name: /Your profile/ })).toHaveAttribute('href', '/account');
    await expect(you.getByRole('link', { name: /Plan and billing/ })).toHaveAttribute('href', '/team/plan');
    await expect(you.getByRole('link', { name: /^Pricing/ })).toHaveAttribute('href', '/pricing');
    await expect(you.getByRole('link', { name: 'Help' })).toHaveAttribute('href', '/help');
    await expect(you.getByRole('link', { name: 'Privacy' })).toHaveAttribute('href', '/privacy');
    await expect(you.locator('[data-sign-out]')).toBeVisible();
    await shot(page, '6-phone-you-sheet');
    await you.locator('[data-shell-sheet-close]').click();
    await expect(you).toHaveCount(0);
  });

  test('no sideways scroll at 320 pixels, signed out', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await seedDesigns(page, DESIGNS);
    await expect(page.locator('[data-home-design]').first()).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('[data-shell-top] [data-sign-in]')).toBeVisible();
    await noSidewaysScroll(page);
  });
});
