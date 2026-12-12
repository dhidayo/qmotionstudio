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
    expect(await places(menu)).toEqual(['studio', 'home', 'profile', 'admin']);
    await expect(menu.locator('[data-account-place="admin"]')).toHaveAttribute('aria-current', 'page');
    await expect(menu.locator('[data-sign-out]')).toBeVisible();
  });
});

test.describe('the logo goes home, still signed in', () => {
  test('from the pricing page, the team console and the profile page', async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await fakeTeamOwner(page);
    await fakeProfile(page, 'owner', { name: 'Grace Example' });
    for (const path of ['/pricing', '/team/people', '/account']) {
      await page.goto(path);
      await expectSignedIn(page, 'Grace');
      await page.locator('[data-site-brand]').first().click();
      await expect(page).toHaveURL(/\/$/);
      await expect(page.locator('.lp-hero')).toBeVisible();
      await expectSignedIn(page, 'Grace');
    }
  });

  test('from the studio', async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await fakeTeamOwner(page);
    await page.goto('/studio?template=pop-float&aspect=1:1&frozen=1500');
    await page.waitForSelector('canvas', { timeout: 20_000 });
    await expect(page.getByRole('button', { name: 'Account: Grace' })).toBeVisible({ timeout: 15_000 });
    await page.locator('[data-studio-brand]').click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.locator('.lp-hero')).toBeVisible({ timeout: 15_000 });
    await expectSignedIn(page, 'Grace');
    // Open Studio from the menu goes back, and / goes on to the studio again after that.
    const menu = await openMenu(page);
    await menu.locator('[data-account-place="studio"]').click();
    await expect(page).toHaveURL(/\/studio/);
    await page.goto('/');
    await expect(page).toHaveURL(/\/studio/);
  });
});

test.describe('the account menu lists the same places for each person', () => {
  test('a member: the team, without managing it, and no admin console', async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await fakeTeamMember(page);
    await page.goto('/pricing');
    const menu = await openMenu(page);
    await expect(menu.locator('[data-account-place="team"]')).toContainText('Your team');
    expect(await places(menu)).toEqual(['studio', 'home', 'profile', 'team', 'inbox']);
  });

  test('an owner: Manage your team', async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await fakeTeamOwner(page);
    await page.goto('/team');
    const menu = await openMenu(page);
    await expect(menu.locator('[data-account-place="team"]')).toContainText('Manage your team');
    await expect(menu.locator('[data-account-place="team"]')).toHaveAttribute('aria-current', 'page');
    expect(await places(menu)).toEqual(['studio', 'home', 'profile', 'team', 'inbox']);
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
    expect(await places(menu)).toEqual(['studio', 'home', 'profile', 'team', 'inbox', 'admin']);
    await page.keyboard.press('Escape');
    await page.goto('/studio?template=pop-float&aspect=1:1&frozen=1500');
    await page.waitForSelector('canvas', { timeout: 20_000 });
    menu = await openMenu(page);
    expect(await places(menu)).toEqual(['studio', 'home', 'profile', 'team', 'inbox', 'admin']);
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

  test('a member has Overview, Team designs and Leave team', async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await fakeTeamMember(page, { locked: true });
    await page.goto('/team/leave');
    const nav = page.getByRole('navigation', { name: 'Team sections' });
    await expect(nav.locator('[data-team-nav]')).toHaveText(['Overview', 'Team designs', 'Leave team']);
    await expect(page.locator('[data-team-locked]')).toBeVisible();
    // A manager's section is not there for a member: the overview instead.
    await page.goto('/team/people');
    await expect(page.locator('[data-team-section="overview"]')).toBeVisible();
    await expect(page.locator('[data-team-member-view]')).toBeVisible();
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
