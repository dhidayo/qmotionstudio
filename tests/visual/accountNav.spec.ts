import { expect, test, type Locator, type Page } from '@playwright/test';
import { SIGNED_OUT_STORAGE, seededState } from '../support/storage';
import { fakeTeamMember, fakeTeamOwner } from '../support/fakeTeam';
import { fakeAdmin } from '../support/fakeAdmin';
import { FAKE_PICTURE_PNG, fakeProfile } from '../support/fakeProfile';

/**
 * Signed in everywhere (D-204).
 *
 * The owner: signed in, every page shows the profile (the avatar and the
 * first name) and Sign out, never Sign in; the logo goes home and stays
 * signed in; one account menu lists the same places everywhere; the team
 * console has navigation that is always showing; and the profile page
 * changes the name and the picture.
 *
 * Vite alone has no account service, so the session, the team API and the
 * profile's calls are stand-ins (tests/support); the real ones are tested in
 * server/account.test.ts and tests/accounts/profile.spec.ts.
 */

test.use({ storageState: async ({ baseURL }, use) => { await use(seededState(SIGNED_OUT_STORAGE, baseURL ?? '')); } });

const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

function profileButton(page: Page): Locator {
  return page.locator('[data-profile-button]').first();
}

async function expectSignedIn(page: Page, first: string): Promise<void> {
  const button = profileButton(page);
  await expect(button).toBeVisible({ timeout: 15_000 });
  await expect(button).toHaveAccessibleName(`Account: ${first}`);
  await expect(button.locator('[data-avatar]')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toHaveCount(0);
}

async function openMenu(page: Page): Promise<Locator> {
  await profileButton(page).click();
  const menu = page.getByRole('dialog', { name: 'Account' });
  await expect(menu).toBeVisible();
  return menu;
}

async function places(menu: Locator): Promise<string[]> {
  return menu.locator('[data-account-place]').evaluateAll((links) => links.map((a) => a.getAttribute('data-account-place') ?? ''));
}

test.describe('the profile on every page', () => {
  for (const [where, viewport] of [['a computer', DESKTOP], ['a phone', PHONE]] as const) {
    test(`home, pricing, order, team, profile and legal pages show the profile and never Sign in, on ${where}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await fakeTeamOwner(page);
      await fakeProfile(page, 'owner', { name: 'Grace Example' });
      // Home, as the logo or Home opens it (the mark lives for the tab).
      await page.addInitScript(() => { sessionStorage.setItem('ms.home', '1'); });
      for (const path of ['/', '/pricing', '/order?plan=pro&billing=monthly&currency=USD', '/team', '/account', '/privacy']) {
        await page.goto(path);
        // On a phone the app shell (D-229) holds the account under its You tab; the site's other pages keep the profile button.
        if (viewport === PHONE && (path === '/team' || path === '/account')) {
          await expect(page.locator('[data-shell-tab="you"]')).toBeVisible({ timeout: 15_000 });
          await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toHaveCount(0);
          continue;
        }
        await expectSignedIn(page, 'Grace');
        if (viewport === DESKTOP) await expect(profileButton(page).locator('[data-profile-first-name]')).toHaveText('Grace');
        expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), path).toBeLessThanOrEqual(0);
      }
      // The menu has Sign out on a site page too.
      const menu = await openMenu(page);
      await expect(menu.locator('[data-sign-out]')).toBeVisible();
      await expect(menu.locator('[data-sign-out-everywhere]')).toBeVisible();
    });
  }

  test('the admin console shows the same profile and menu', async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await fakeAdmin(page);
    await page.goto('/admin');
    await expect(page.locator('[data-admin-console]')).toBeVisible({ timeout: 15_000 });
    await expect(profileButton(page)).toHaveAccessibleName('Account: The');
    const menu = await openMenu(page);
    expect(await places(menu)).toEqual(['studio', 'home', 'designs', 'profile', 'admin']);
    await expect(menu.locator('[data-account-place="admin"]')).toHaveAttribute('aria-current', 'page');
    await expect(menu.locator('[data-sign-out]')).toBeVisible();
  });
});

test.describe('the logo goes to Home, still signed in', () => {
  test('from the pricing page, the team console and the profile page', async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await fakeTeamOwner(page);
    await fakeProfile(page, 'owner', { name: 'Grace Example' });
    for (const path of ['/pricing', '/team/people', '/account']) {
      await page.goto(path);
      await expectSignedIn(page, 'Grace');
      await page.locator('[data-site-brand]').first().click();
      // Signed in, the logo is Home (D-213, D-216).
      await expect(page).toHaveURL(/\/home$/);
      await expect(page.locator('[data-home-page]')).toBeVisible();
      await expectSignedIn(page, 'Grace');
    }
  });

  test('from the studio', async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await fakeTeamOwner(page);
    await page.goto('/studio?template=pop-float&aspect=1:1&frozen=1500');
    await page.waitForSelector('canvas', { timeout: 20_000 });
    await expect(page.getByRole('button', { name: 'Account: Grace' })).toBeVisible({ timeout: 15_000 });
    // On a computer the logo is not a second link beside the Home pill (D-231); the pill is the way back to Home.
    await expect(page.locator('[data-studio-brand]')).not.toHaveAttribute('href');
    await expect(page.locator('[data-studio-brand] a')).toHaveCount(0);
    await page.locator('[data-place-switch] [data-studio-home]').click();
    await expect(page).toHaveURL(/\/home$/);
    await expect(page.locator('[data-home-page]')).toBeVisible({ timeout: 15_000 });
    await expectSignedIn(page, 'Grace');
    // Open Studio from the menu goes back, and / goes to Home again after that (D-216).
    const menu = await openMenu(page);
    await menu.locator('[data-account-place="studio"]').click();
    await expect(page).toHaveURL(/\/studio/);
    await page.goto('/');
    await expect(page).toHaveURL(/\/home$/);
    // Home beside Image and Video (D-217): the same way back, in the place switch.
    await page.goto('/studio?template=pop-float&aspect=1:1&frozen=1500');
    await page.waitForSelector('canvas', { timeout: 20_000 });
    const home = page.locator('[data-place-switch] [data-studio-home]');
    await expect(home).toHaveAccessibleName('Home');
    await expect(home).toHaveAttribute('href', '/home');
    await expect(page.locator('[data-place-switch]').getByRole('group', { name: 'Mode' }).getByRole('button')).toHaveText(['Image', 'Video']);
    await home.click();
    await expect(page).toHaveURL(/\/home$/);
    await expect(page.locator('[data-home-page]')).toBeVisible({ timeout: 15_000 });
  });
});

test.describe('the account menu lists the same places for each person', () => {
  test('a member: the team, without managing it, and no admin console', async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await fakeTeamMember(page);
    await page.goto('/pricing');
    const menu = await openMenu(page);
    // One name for the place, Team (D-231); the hint says what a member can do there.
    await expect(menu.locator('[data-account-place="team"]')).toContainText('Team');
    await expect(menu.locator('[data-account-place="team"]')).toContainText('Your team, its designs and your place on it');
    expect(await places(menu)).toEqual(['studio', 'home', 'designs', 'profile', 'team', 'inbox']);
    await expect(menu.locator('[data-account-place="studio"]')).toContainText('Open Studio');
    // A member reaches the plan (the team) and the prices, and Help (D-231).
    const extras = await menu.locator('[data-account-extra]').evaluateAll((links) => links.map((a) => [a.getAttribute('data-account-extra'), a.getAttribute('href')]));
    expect(extras).toEqual([['plan', '/team'], ['pricing', '/pricing'], ['help', '/help']]);
  });

  test('an owner: Team, to manage it', async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await fakeTeamOwner(page);
    await page.goto('/team');
    const menu = await openMenu(page);
    await expect(menu.locator('[data-account-place="team"]')).toContainText('People, invitations, seats and the plan');
    await expect(menu.locator('[data-account-place="team"]')).toHaveAttribute('aria-current', 'page');
    expect(await places(menu)).toEqual(['studio', 'home', 'designs', 'profile', 'team', 'inbox']);
    // Escape closes it and gives focus back to the button.
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(profileButton(page)).toBeFocused();
  });

  test('an owner who is a platform admin: the admin console too, in the studio and on the site', async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await fakeTeamOwner(page, { admin: true });
    await page.goto('/pricing');
    let menu = await openMenu(page);
    expect(await places(menu)).toEqual(['studio', 'home', 'designs', 'profile', 'team', 'inbox', 'admin']);
    await page.keyboard.press('Escape');
    await page.goto('/studio?template=pop-float&aspect=1:1&frozen=1500');
    await page.waitForSelector('canvas', { timeout: 20_000 });
    menu = await openMenu(page);
    expect(await places(menu)).toEqual(['studio', 'home', 'designs', 'profile', 'team', 'inbox', 'admin']);
    await expect(menu.locator('[data-account-place="studio"]')).toHaveAttribute('aria-current', 'page');
  });
});

test.describe('the team console', () => {
  test('a keyboard moves between the sections, and each has its own address', async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await fakeTeamOwner(page, { domain: 'claimed' });
    await page.goto('/team');
    const nav = page.getByRole('navigation', { name: 'Team sections' });
    await expect(nav).toBeVisible({ timeout: 15_000 });
    const labels = await nav.locator('[data-team-nav]').allTextContents();
    expect(labels).toEqual(['Overview', 'People', 'Invitations', 'Team designs', 'Company domain', 'Plan and seats']);
    await expect(nav.locator('[data-team-nav="overview"]')).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('[data-seats-used]')).toBeVisible();

    // Tab to People and open it with Enter.
    await nav.locator('[data-team-nav="overview"]').focus();
    await page.keyboard.press('Tab');
    await expect(nav.locator('[data-team-nav="people"]')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/team\/people$/);
    await expect(page.locator('[data-team-section="people"]')).toBeVisible();
    await expect(page.locator('[data-team-section-title]')).toHaveText('People');
    await expect(page.locator('[data-team-section-title]')).toBeFocused();
    await expect(nav.locator('[data-team-nav="people"]')).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('[data-team-members] [data-avatar]').first()).toBeVisible();

    for (const [id, check] of [['invitations', '[data-invite-email]'], ['domain', '[data-team-domain]'], ['plan', '[data-team-renew]']] as const) {
      await nav.locator(`[data-team-nav="${id}"]`).click();
      await expect(page).toHaveURL(new RegExp(`/team/${id}$`));
      await expect(page.locator(check)).toBeVisible();
    }
    await expect(page.locator('[data-team-renew]')).toHaveAttribute('href', '/order?plan=team&seats=6');
    await expect(page.locator('[data-team-change-seats]')).toHaveAttribute('href', '/pricing');

    // Back goes to the last section; a deep link opens its section.
    await page.goBack();
    await expect(page.locator('[data-team-section="domain"]')).toBeVisible();
    await page.goto('/team/invitations');
    await expect(page.locator('[data-team-section="invitations"]')).toBeVisible();
    await expect(page.locator('[data-team-invite]')).toHaveCount(1);
  });

  test('a member has Overview, People, Team designs and Leave team', async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await fakeTeamMember(page, { locked: true });
    await page.goto('/team/leave');
    const nav = page.getByRole('navigation', { name: 'Team sections' });
    await expect(nav.locator('[data-team-nav]')).toHaveText(['Overview', 'People', 'Team designs', 'Leave team']);
    await expect(page.locator('[data-team-locked]')).toBeVisible();
    // A manager's section is not there for a member: "Page not found", with the way back to the overview (D-231).
    await page.goto('/team/invitations');
    await expect(page.locator('[data-team-section-missing]')).toBeVisible();
    await page.locator('[data-team-overview-link]').click();
    await expect(page.locator('[data-team-section="overview"]')).toBeVisible();
    await expect(page.locator('[data-team-member-view]')).toBeVisible();
  });

  test('a member sees who they work with on People, read only (D-205)', async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await fakeTeamMember(page);
    await page.goto('/team/people');
    const people = page.locator('[data-team-people]');
    await expect(people.locator('[data-team-person]')).toHaveCount(4);
    // The owner first and marked; each person's name, address and role.
    const owner = people.locator('[data-team-person]').first();
    await expect(owner).toHaveAttribute('data-team-owner-row', '');
    await expect(owner).toContainText('Grace Example');
    await expect(owner).toContainText('owner@acme.example.test');
    await expect(owner.locator('[data-person-role]')).toHaveText('Owner');
    await expect(people.locator('[data-team-person="ada@acme.example.test"] [data-person-role]')).toHaveText('Admin');
    await expect(people.locator('[data-team-person="mary@acme.example.test"] [data-person-role]')).toHaveText('Viewer');
    await expect(people.locator('[data-team-person="joan@freelance.example.test"]')).toContainText('You');
    // Read only: no role pickers, no Remove.
    await expect(page.locator('[data-team-section="people"] select, [data-team-section="people"] [data-remove-member]')).toHaveCount(0);
    if (process.env['D205_SHOTS'] !== undefined) await page.screenshot({ path: `${process.env['D205_SHOTS']}/member-people-computer.png`, fullPage: true });
  });

  test('on a phone, a member\'s People is in the row of sections', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 760 });
    await fakeTeamMember(page);
    await page.goto('/team');
    const nav = page.getByRole('navigation', { name: 'Team sections' });
    await nav.locator('[data-team-nav="people"]').click();
    await expect(page).toHaveURL(/\/team\/people$/);
    await expect(page.locator('[data-team-people] [data-team-person]')).toHaveCount(4);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    if (process.env['D205_SHOTS'] !== undefined) await page.screenshot({ path: `${process.env['D205_SHOTS']}/member-people-phone.png`, fullPage: true });
  });

  test('on a phone, the sections are a row across the top, and the page does not scroll sideways', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await fakeTeamOwner(page);
    await page.goto('/team');
    const nav = page.getByRole('navigation', { name: 'Team sections' });
    await expect(nav).toBeVisible({ timeout: 15_000 });
    const boxes = await nav.locator('[data-team-nav]').evaluateAll((links) => links.map((a) => a.getBoundingClientRect()));
    // One row: every link at the same height, each at least 44 pixels tall.
    expect(new Set(boxes.map((b) => Math.round(b.top))).size).toBe(1);
    for (const box of boxes) expect(box.height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    await nav.locator('[data-team-nav="plan"]').click();
    await expect(page).toHaveURL(/\/team\/plan$/);
    await expect(page.locator('[data-team-renew]')).toBeVisible();
  });
});

test.describe('the profile page', () => {
  test('changes the name and the picture, and the header follows', async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await fakeTeamOwner(page);
    const profile = await fakeProfile(page, 'owner', { name: 'Grace Example' });
    await page.goto('/account');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your profile');
    await expect(page.locator('[data-profile-email]')).toContainText('owner@acme.example.test');
    await expect(page.locator('[data-profile-page]')).toContainText('Your email address cannot be changed here.');

    // The name: refused when empty, saved otherwise, and the button's first name follows.
    const name = page.locator('[data-profile-name]');
    await expect(name).toHaveValue('Grace Example');
    await name.fill('   ');
    await page.locator('[data-profile-save-name]').click();
    await expect(page.locator('[data-profile-name-error]')).toHaveText('Type your name.');
    await expect(name).toHaveAttribute('aria-invalid', 'true');
    await name.fill('  Ada Lovelace ');
    await page.locator('[data-profile-save-name]').click();
    await expect(page.locator('[data-profile-name-status]')).toContainText('saved');
    expect(profile.name()).toBe('Ada Lovelace');
    await expect(profileButton(page)).toHaveAccessibleName('Account: Ada');
    await expect(profileButton(page).locator('[data-avatar="initials"]')).toHaveText('AL');

    // The picture: uploaded, shown on the page and in the header, then removed.
    await page.locator('[data-profile-file]').setInputFiles({ name: 'me.png', mimeType: 'image/png', buffer: FAKE_PICTURE_PNG });
    await expect(page.locator('[data-profile-picture-status]')).toContainText('saved', { timeout: 10_000 });
    expect(profile.uploads()).toBe(1);
    await expect(page.locator('[data-profile-picture] [data-avatar="picture"]')).toBeVisible();
    await expect(profileButton(page).locator('[data-avatar="picture"]')).toBeVisible();
    await expect(page.locator('[data-profile-upload]')).toHaveText('Replace picture');
    await page.locator('[data-profile-remove]').click();
    await expect(page.locator('[data-profile-picture-status]')).toContainText('removed');
    expect(profile.image()).toBeNull();
    await expect(profileButton(page).locator('[data-avatar="initials"]')).toBeVisible();
    await expect(page.locator('[data-profile-remove]')).toHaveCount(0);
  });

  test('refuses a file that is not a picture, plainly', async ({ page }) => {
    await page.setViewportSize(PHONE);
    await fakeTeamOwner(page);
    await fakeProfile(page, 'owner', { name: 'Grace Example' });
    await page.goto('/account');
    await page.locator('[data-profile-file]').setInputFiles({ name: 'notes.png', mimeType: 'image/png', buffer: Buffer.from('not a picture') });
    await expect(page.locator('[data-profile-picture-status]')).toContainText('picture', { timeout: 10_000 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });

  test('asks to sign in when signed out', async ({ page }) => {
    await page.goto('/account');
    await expect(page.locator('[data-profile-sign-in]')).toBeVisible({ timeout: 15_000 });
  });
});

test.describe('D-205: the bar and the menu', () => {
  const SHOTS = process.env['D205_SHOTS'];

  /** The bar's last control, and the order of the theme toggle, Open Studio and the account in it. */
  async function barEnd(page: Page): Promise<string[]> {
    return page.locator('.lp-nav-end, .sh-top-end').first().evaluate((end) => Array.from(end.children)
      .filter((el) => (el as HTMLElement).offsetParent !== null)
      .map((el) => {
        if (el.hasAttribute('data-profile-button')) return 'profile';
        if (el.hasAttribute('data-inbox-button')) return 'inbox';
        if (el.classList.contains('lp-phone-menu')) return 'menu';
        if (el.hasAttribute('data-sign-in')) return 'sign-in';
        if (el.hasAttribute('data-open-studio') || el.textContent.trim() === 'Open Studio') return 'open-studio';
        if (el.matches('[data-theme-toggle], .lp-hide-sm') || /theme/i.test(el.getAttribute('aria-label') ?? '')) return 'theme';
        return el.tagName.toLowerCase();
      }));
  }

  test('signed in, the profile button is the last thing in the site\'s bar on every page', async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await fakeTeamOwner(page);
    await fakeProfile(page, 'owner', { name: 'Grace Example' });
    await page.addInitScript(() => { sessionStorage.setItem('ms.home', '1'); });
    for (const path of ['/', '/pricing', '/order?plan=pro&billing=monthly&currency=USD', '/team', '/account', '/privacy']) {
      await page.goto(path);
      await expect(profileButton(page)).toBeVisible({ timeout: 15_000 });
      // Messages (D-208) stands just before the profile, which stays last.
      // Inside the app shell (D-229) Create lives in the sidebar, so the bar ends with the theme, the Inbox and the profile.
      const shell = path === '/team' || path === '/account';
      expect(await barEnd(page), path).toEqual(shell ? ['theme', 'inbox', 'profile'] : ['theme', 'open-studio', 'inbox', 'profile']);
      if (path === '/' && SHOTS !== undefined) await page.locator('.lp-header').screenshot({ path: `${SHOTS}/site-header-signed-in.png` });
    }
  });

  test('signed out, Sign in takes the last place, and on a phone too', async ({ page }) => {
    for (const viewport of [DESKTOP, PHONE]) {
      await page.setViewportSize(viewport);
      await page.goto('/pricing');
      await expect(page.locator('[data-sign-in]')).toBeVisible({ timeout: 15_000 });
      const order = await barEnd(page);
      expect(order.at(-1)).toBe('sign-in');
      expect(order.slice(-2)).toEqual(['open-studio', 'sign-in']);
    }
  });

  test('in the studio, the Plan row is a link: the owner to the plan and seats', async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await fakeTeamOwner(page);
    await page.goto('/studio?template=pop-float&aspect=1:1&frozen=1500');
    const menu = await openMenu(page);
    const plan = menu.locator('[data-plan-link]');
    await expect(plan).toHaveAttribute('href', '/team/plan', { timeout: 15_000 });
    await expect(plan).toContainText('Team of 6');
    if (SHOTS !== undefined) await menu.screenshot({ path: `${SHOTS}/studio-menu-plan-link.png` });
    await plan.click();
    await expect(page).toHaveURL(/\/team\/plan$/);
    await expect(page.locator('[data-team-section="plan"]')).toBeVisible({ timeout: 15_000 });
  });

  test('in the studio, a member\'s Plan row goes to the team', async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await fakeTeamMember(page);
    await page.goto('/studio?template=pop-float&aspect=1:1&frozen=1500');
    const menu = await openMenu(page);
    await expect(menu.locator('[data-plan-link]')).toHaveAttribute('href', '/team', { timeout: 15_000 });
  });

  test('an account with no name is offered Add your name, to the profile, in the studio and on the site', async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    // The member stand-in has no name, as an account made by an emailed code.
    await fakeTeamMember(page);
    await page.goto('/pricing');
    let menu = await openMenu(page);
    await expect(menu.locator('[data-add-name]')).toHaveAttribute('href', '/account');
    // One entry for the profile (D-231): "Add your name" is the profile's place, not a second link beside it.
    await expect(menu.locator('[data-account-place="profile"]')).toContainText('Add your name');
    await expect(menu.getByText('Your profile', { exact: true })).toHaveCount(0);
    await expect(menu.locator('a[href="/account"]')).toHaveCount(1);
    await page.goto('/studio?template=pop-float&aspect=1:1&frozen=1500');
    menu = await openMenu(page);
    await menu.locator('[data-add-name]').click();
    await expect(page).toHaveURL(/\/account$/);
  });

  test('an account with a name is not asked for one', async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await fakeTeamOwner(page);
    await page.goto('/pricing');
    const menu = await openMenu(page);
    await expect(menu.locator('[data-account-state]')).toHaveText('Grace Example');
    await expect(menu.locator('[data-add-name]')).toHaveCount(0);
  });
});
