import { expect, test, type Page } from '@playwright/test';
import { SIGNED_OUT_STORAGE, seededState } from '../support/storage';
import { FAKE_CODE, fakeAuth, signInByCode } from '../support/fakeAuth';
import { BRAND } from '../../src/brand';

/**
 * The landing page and signing in on this device (D-175).
 *
 * "On the landing page, I should be able to click on Open Studio … and if
 * logged in, redirect to the designer view until signed out to come back to
 * landing page." `/` is the landing page, `/studio` the editor, and a
 * signed-in visit to `/` goes straight on. These start signed out, with
 * nothing stored, as a first visit does; the rest of the suite is seeded as
 * signed in (tests/support/storage.ts).
 *
 * D-177: "You will allow users to go to the Studio and only let signed out
 * users to sign-in when exporting", and "The sign-in to export is only
 * applicable when pro content is used." Open Studio does not sign in, and
 * only an export with something Pro in it asks.
 *
 * D-187: signing in is a real account now, through the sign-in sheet. Vite
 * alone has no account service, so these answer `/api/auth` with a stand-in
 * (tests/support/fakeAuth.ts); the real one is tested in tests/accounts.
 */

const SIGNED_OUT = { cookies: [], origins: [] };

async function session(page: Page): Promise<string | null> {
  return page.evaluate(() => localStorage.getItem('ms.account'));
}

async function studioOpen(page: Page): Promise<void> {
  await expect(page).toHaveURL(/\/studio/);
  await page.waitForSelector('canvas', { timeout: 20_000 });
}

test.describe('signed out', () => {
  test.use({ storageState: SIGNED_OUT });

  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    test(`the landing page draws at ${viewport.width} wide, with nowhere to scroll sideways`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.goto('/');
      await expect(page).toHaveURL(/\/$/);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your photos, moving in minutes.');
      const header = page.getByRole('navigation', { name: 'Main' });
      await expect(header.getByRole('button', { name: 'Sign in' })).toBeVisible();
      await expect(header.getByRole('button', { name: 'Open Studio' })).toBeVisible();
      for (const id of ['how', 'designs', 'pricing']) await expect(page.locator(`#${id}`)).toBeAttached();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
      // The editor is not drawn, and no editor canvas is on the page.
      await expect(page.locator('[data-app-menu], [data-phone-menu]')).toHaveCount(0);
    });
  }

  test('the page is titled with the name, and the hero says how to say it (D-198)', async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveTitle(new RegExp(BRAND.name));
    await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: `${BRAND.name}, top of the page` })).toBeVisible();
    const line = page.locator('[data-name-line]');
    await expect(line).toHaveText(`${BRAND.name} (${BRAND.pronunciation}): ${BRAND.tagline}`);
    // The spelling-out is for reading: a screen reader says the name itself and hears the name and its meaning.
    await expect(line.getByText(`(${BRAND.pronunciation})`)).toHaveAttribute('aria-hidden', 'true');
    expect(await line.evaluate((el) => {
      const read = (node: Node): string => node instanceof Element && node.getAttribute('aria-hidden') === 'true'
        ? ''
        : node.nodeType === Node.TEXT_NODE ? node.textContent ?? '' : [...node.childNodes].map(read).join('');
      return read(el);
    })).toBe(`${BRAND.name}: ${BRAND.tagline}`);
  });

  test('Open Studio opens the studio without signing in (D-177)', async ({ page }) => {
    await page.goto('/');
    expect(await session(page)).toBeNull();
    // The landing page keeps Clay: no studio surface (D-176) on it.
    await expect(page.locator('html')).not.toHaveAttribute('data-surface', /.*/);
    await page.locator('.lp-hero').getByRole('button', { name: 'Open Studio' }).click();
    await studioOpen(page);
    await expect(page.locator('.lp-hero')).toHaveCount(0);
    await expect(page.locator('html')).toHaveAttribute('data-surface', 'studio');
    expect(await session(page)).toBeNull();
    // Not signed in, so / is the landing page again; /studio opens the studio, still without signing in.
    await page.goto('/');
    await expect(page.locator('.lp-hero')).toBeVisible();
    await page.goto('/studio');
    await studioOpen(page);
    expect(await session(page)).toBeNull();
  });

  test('Sign in in the header opens the sign-in sheet, and then the studio', async ({ page }) => {
    await fakeAuth(page);
    await page.goto('/');
    await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Sign in' }).click();
    const sheet = page.getByRole('dialog', { name: 'Sign in' });
    await expect(sheet).toBeVisible();
    await expect(sheet.locator('[data-google]')).toBeVisible();
    await signInByCode(page);
    await studioOpen(page);
    expect(await session(page)).not.toBeNull();
  });

  test('a deep link still opens the studio, at / and at /studio, without signing in', async ({ page }) => {
    await page.goto('/?template=pop-float&aspect=1:1&frozen=1500');
    await studioOpen(page);
    await expect(page).toHaveURL(/\/studio\?template=pop-float&aspect=1:1&frozen=1500$/);
    expect(await session(page)).toBeNull();
    await page.goto('/studio?template=quick-pitch&aspect=9:16');
    await studioOpen(page);
    expect(await session(page)).toBeNull();
  });

  test('a card in the showcase opens that design in the studio', async ({ page }) => {
    await page.goto('/');
    await page.locator('#designs').scrollIntoViewIfNeeded();
    await page.locator('.lp-filters').getByRole('button', { name: 'Products and sales' }).click();
    const card = page.locator('[data-design-link]').first();
    const id = await card.getAttribute('data-design-link');
    expect(id).not.toBeNull();
    await card.click();
    await studioOpen(page);
    await expect(page).toHaveURL(new RegExp(`template=${id ?? ''}`));
    expect(await session(page)).toBeNull();
    if (process.env['PW_PROD'] !== '1') {
      const opened = await page.evaluate(() => (globalThis as unknown as {
        __motionStudio: { editor: { getState: () => { project: { scenes: { templateId: string }[] } } } };
      }).__motionStudio.editor.getState().project.scenes[0]?.templateId);
      expect(opened).toBe(id);
    }
  });

  test('a keyboard alone reaches Open Studio and opens the studio', async ({ page }) => {
    await page.goto('/');
    await page.waitForSelector('.lp-hero');
    // The first stop is the way past the header.
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
    let reached = false;
    for (let i = 0; i < 20 && !reached; i++) {
      await page.keyboard.press('Tab');
      reached = await page.evaluate(() => document.activeElement?.closest('.lp-hero')?.querySelector('[data-open-studio]') === document.activeElement);
    }
    expect(reached).toBe(true);
    const ring = await page.evaluate(() => getComputedStyle(document.activeElement as Element).outlineStyle);
    expect(ring).not.toBe('none');
    await page.keyboard.press('Enter');
    await studioOpen(page);
    expect(await session(page)).toBeNull();
  });

  test('the hero plays the app’s own designs, and Pause stops them', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('[data-hero-canvas].is-drawn')).toHaveCount(2, { timeout: 20_000 });
    await expect(page.locator('[data-hero]')).toHaveAttribute('data-hero-playing', 'true');
    // Pause, for anyone who wants it still (WCAG 2.2.2).
    await page.locator('[data-hero-pause]').click();
    await expect(page.locator('[data-hero]')).toHaveAttribute('data-hero-playing', 'false');
  });

  test('reduced motion: the designs are drawn and stay on their picture', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await expect(page.locator('[data-hero-canvas].is-drawn')).toHaveCount(2, { timeout: 20_000 });
    await page.waitForTimeout(500);
    await expect(page.locator('[data-hero]')).toHaveAttribute('data-hero-playing', 'false');
    // Nothing on the page itself keeps moving either.
    const running = await page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running' && Number(a.effect?.getComputedTiming().duration ?? 0) > 1).length);
    expect(running).toBe(0);
  });
});

/*
 * The production build (D-171's run): the host serves the page at /studio,
 * the installed app opens there, and the service worker serves it offline.
 */
test.describe('the production build', () => {
  test.skip(process.env['PW_PROD'] !== '1', 'The service worker and the manifest exist only in the production build.');

  test('the installed app opens Home, and /studio and Home open offline', async ({ page, context, request }) => {
    test.setTimeout(120_000);
    const manifest = await (await request.get('/manifest.webmanifest')).json() as { start_url: string };
    // The installed app opens Home (D-213).
    expect(manifest.start_url).toBe('/home');
    expect((await request.get('/studio')).status()).toBe(200);

    await page.goto('/studio');
    await studioOpen(page);
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
      if (!navigator.serviceWorker.controller) {
        await new Promise<void>((resolve) => {
          navigator.serviceWorker.addEventListener('controllerchange', () => { resolve(); }, { once: true });
        });
      }
    });
    await context.setOffline(true);
    await page.goto('/studio');
    await studioOpen(page);
    // Signed in, `/` is Home offline too (D-213, D-216), and so is /home.
    await page.goto('/');
    await expect(page).toHaveURL(/\/home$/);
    await expect(page.locator('[data-home-page]')).toBeVisible({ timeout: 15_000 });
    await page.goto('/home');
    await expect(page.locator('[data-home-page]')).toBeVisible({ timeout: 15_000 });
    // And signed out, the landing page, from the same cache.
    await page.evaluate(() => { localStorage.removeItem('ms.account'); });
    await page.goto('/');
    await expect(page.locator('.lp-hero')).toBeVisible();
  });
});

/*
 * Signed out in the studio (D-177): the suite's own seed less the session, as
 * anyone who pressed Open Studio finds it.
 */
const FREE_IMAGE = '/studio?template=pop-float&aspect=1:1&frozen=1500';
const PRO_IMAGE = '/studio?template=pop-blowout&aspect=1:1&frozen=1500';

async function openExport(page: Page, url: string, how: 'button' | 'keys' = 'button'): Promise<void> {
  await page.goto(url);
  await studioOpen(page);
  await page.waitForTimeout(800);
  if (how === 'keys') await page.keyboard.press('ControlOrMeta+e');
  else await page.getByTitle(/^Export \(/).click();
  await expect(page.getByRole('dialog', { name: 'Export' })).toBeVisible();
}

const prompt = (page: Page) => page.getByRole('dialog', { name: 'Sign in to export' });
const exportImage = (page: Page) => page.getByRole('dialog', { name: 'Export' }).getByRole('button', { name: 'Export image' });
const saved = (page: Page) => page.getByRole('dialog', { name: 'Export' }).locator('[data-image-done]');

test.describe('signed out, in the studio', () => {
  test.use({ storageState: async ({ baseURL }, use) => { await use(seededState(SIGNED_OUT_STORAGE, baseURL ?? '')); } });

  test('a Free design exports straight away, without asking to sign in', async ({ page }) => {
    await openExport(page, FREE_IMAGE);
    await exportImage(page).click();
    await expect(saved(page)).toBeVisible({ timeout: 30_000 });
    await expect(prompt(page)).toHaveCount(0);
    expect(await session(page)).toBeNull();
  });

  test('a Pro design asks to sign in at Export, says why, and then exports', async ({ page }) => {
    await fakeAuth(page);
    await openExport(page, PRO_IMAGE);
    // Opening the window asks nothing: the question is the window's own Export's.
    await expect(prompt(page)).toHaveCount(0);
    await exportImage(page).click();
    await expect(prompt(page)).toBeVisible();
    await expect(prompt(page)).toContainText('This export uses Pro features (a Pro design). Sign in to export it.');
    // The notice every sign-in shows (D-194), with the Terms and the Privacy policy.
    await expect(prompt(page).locator('[data-consent-notice]')).toContainText('By continuing you agree to the Terms');
    // Focus starts in the email field, for a keyboard.
    await expect(prompt(page).getByLabel('Email')).toBeFocused();
    await signInByCode(page);
    await expect(page.locator('[data-sign-in-sheet]')).toHaveCount(0);
    await expect(saved(page)).toBeVisible({ timeout: 30_000 });
    expect(await session(page)).not.toBeNull();
    // Signed in now, the next export does not ask.
    await page.getByRole('dialog', { name: 'Export' }).getByRole('button', { name: 'Export again' }).click();
    await expect(page.getByRole('dialog', { name: 'Export' }).getByRole('button', { name: 'Export again' })).toBeEnabled({ timeout: 30_000 });
    await expect(prompt(page)).toHaveCount(0);
  });

  test('Close, or Escape, closes it and changes nothing', async ({ page }) => {
    await openExport(page, PRO_IMAGE);
    await exportImage(page).click();
    await prompt(page).getByRole('button', { name: 'Close' }).click();
    await expect(prompt(page)).toHaveCount(0);
    // The export window is still open as it was, nothing saved, nobody signed in.
    await expect(page.getByRole('dialog', { name: 'Export' })).toBeVisible();
    await expect(saved(page)).toHaveCount(0);
    expect(await session(page)).toBeNull();
    await expect(exportImage(page)).toBeFocused();
    // Escape is Close, and is the sheet's alone: the export window stays.
    await exportImage(page).click();
    await expect(prompt(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(prompt(page)).toHaveCount(0);
    await expect(page.getByRole('dialog', { name: 'Export' })).toBeVisible();
    expect(await session(page)).toBeNull();
  });

  test('on Pro, a Free design asks only once a Pro size is chosen', async ({ page }) => {
    await page.addInitScript(() => { localStorage.setItem('ms.tier', 'pro'); });
    await openExport(page, '/studio?template=tn-youtube-bold&aspect=16:9');
    const dialog = page.getByRole('dialog', { name: 'Export' });
    await dialog.getByRole('radio', { name: /^3840 × 2160/ }).click();
    await exportImage(page).click();
    await expect(prompt(page)).toContainText('a picture larger than Free saves');
    await prompt(page).getByRole('button', { name: 'Close' }).click();
    await dialog.getByRole('radio', { name: /^1920 × 1080/ }).click();
    await exportImage(page).click();
    await expect(saved(page)).toBeVisible({ timeout: 30_000 });
    await expect(prompt(page)).toHaveCount(0);
    expect(await session(page)).toBeNull();
  });

  test('⌘E or Ctrl+E reaches the same question', async ({ page }) => {
    await openExport(page, PRO_IMAGE, 'keys');
    await exportImage(page).click();
    await expect(prompt(page)).toBeVisible();
  });

  test('on a phone, the phone’s Export reaches it, with answers a thumb can press', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(PRO_IMAGE);
    await studioOpen(page);
    await page.waitForTimeout(800);
    await page.getByRole('button', { name: 'Export', exact: true }).click();
    await exportImage(page).click();
    await expect(prompt(page)).toBeVisible();
    /*
     * Measured once the sheet has risen. While it moves, its buttons' edges are
     * transformed one at a time and a 44-pixel button can read 43.99997.
     */
    await prompt(page).evaluate((sheet) => Promise.all(
      sheet.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => undefined)),
    ));
    for (const name of ['Continue with Google', 'Email me a code', 'Close']) {
      const box = await prompt(page).getByRole('button', { name }).boundingBox();
      expect(box?.height ?? 0, name).toBeGreaterThanOrEqual(44);
    }
  });

  test('the account menu says Not signed in, and signs in from there', async ({ page }) => {
    await fakeAuth(page);
    await page.goto(FREE_IMAGE);
    await studioOpen(page);
    await page.getByRole('button', { name: 'Account' }).click();
    const menu = page.getByRole('dialog', { name: 'Account' });
    await expect(menu).toContainText('Not signed in');
    await expect(menu.locator('[data-sign-out]')).toHaveCount(0);
    // The plan and the preferences are there signed out too.
    await expect(menu.getByRole('group', { name: 'Theme' })).toBeVisible();
    await expect(menu.getByText('Plan and billing', { exact: true })).toBeVisible();
    await menu.locator('[data-account-sign-in]').click();
    await expect(page.getByRole('dialog', { name: 'Sign in' })).toBeVisible();
    await signInByCode(page);
    await expect(page.locator('[data-sign-in-sheet]')).toHaveCount(0);
    // The menu stays open, now signed in, with focus on what took the button's place.
    await expect(menu).toContainText('tester@example.test');
    await expect(menu.locator('[data-add-passkey]')).toBeFocused();
    expect(await session(page)).not.toBeNull();
    await expect(page).toHaveURL(/\/studio/);
  });
});

test.describe('signed in', () => {
  test('exporting a Pro design never asks to sign in (D-177)', async ({ page }) => {
    await openExport(page, PRO_IMAGE);
    await exportImage(page).click();
    await expect(saved(page)).toBeVisible({ timeout: 30_000 });
    await expect(prompt(page)).toHaveCount(0);
  });

  test('a visit to / goes straight to Home, without drawing the landing page (D-213, D-216)', async ({ page }) => {
    await page.addInitScript(() => {
      new MutationObserver(() => {
        if (document.querySelector('.lp-hero')) (globalThis as unknown as { __landingSeen: boolean }).__landingSeen = true;
      }).observe(document, { childList: true, subtree: true });
    });
    await page.goto('/');
    await expect(page).toHaveURL(/\/home$/);
    await expect(page.locator('[data-home-page]')).toBeVisible({ timeout: 20_000 });
    expect(await page.evaluate(() => (globalThis as unknown as { __landingSeen?: boolean }).__landingSeen === true)).toBe(false);
  });

  test('Sign out, confirmed, returns to the landing page and keeps the designs', async ({ page }) => {
    await page.goto('/studio');
    await studioOpen(page);
    await page.getByRole('button', { name: 'Account' }).click();
    const menu = page.getByRole('dialog', { name: 'Account' });
    await menu.locator('[data-sign-out]').click();
    await expect(menu).toContainText('Your designs stay on this device.');
    await menu.locator('[data-sign-out-confirm="sign-out"]').click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.locator('.lp-hero')).toBeVisible();
    await expect(page.locator('html')).not.toHaveAttribute('data-surface', /.*/);
    expect(await session(page)).toBeNull();
    // Back goes to the studio's address, and the studio comes back calm; Forward returns here in Clay.
    await page.goBack();
    await studioOpen(page);
    await expect(page.locator('html')).toHaveAttribute('data-surface', 'studio');
    await page.evaluate(() => { localStorage.removeItem('ms.account'); });
    await page.goForward();
    await expect(page.locator('.lp-hero')).toBeVisible();
    await expect(page.locator('html')).not.toHaveAttribute('data-surface', /.*/);
    // The project is still there for the next time.
    await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Open Studio' }).click();
    await studioOpen(page);
  });

  test('the account menu: plan, theme, help, and Escape closes it where it opened', async ({ page }) => {
    await page.goto('/?template=pop-float&aspect=1:1&frozen=1500');
    await studioOpen(page);
    const button = page.getByRole('button', { name: 'Account' });
    await button.click();
    const menu = page.getByRole('dialog', { name: 'Account' });
    await expect(menu).toBeVisible();
    await expect(menu).toContainText('tester@example.test');
    await expect(menu.locator('[data-plan]')).toContainText('Free');
    for (const action of ['add-passkey', 'sign-out', 'sign-out-everywhere', 'delete-account']) {
      await expect(menu.locator(`[data-${action}]`)).toBeVisible();
    }
    await expect(menu.getByRole('group', { name: 'Theme' })).toBeVisible();
    await menu.getByRole('button', { name: 'Dark', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await menu.getByRole('button', { name: 'Light', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(button).toBeFocused();
    await button.click();
    await page.getByRole('dialog', { name: 'Account' }).getByRole('button', { name: /Keyboard shortcuts|Touch gestures/ }).click();
    await expect(page.getByRole('dialog', { name: /Keyboard shortcuts|Touch gestures/ })).toBeVisible();
  });

  test('on a phone, the same menu from the phone’s top bar', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/?template=pop-float&aspect=1:1&frozen=1500');
    await studioOpen(page);
    const button = page.getByRole('button', { name: 'Account' });
    const box = await button.boundingBox();
    expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    await button.click();
    await expect(page.getByRole('dialog', { name: 'Account' }).locator('[data-sign-out]')).toBeVisible();
  });
});

/**
 * The sign-in sheet's fixes (D-205): "Send a new code" once blanked the page;
 * a mistyped provider ("gmai.com") is asked about before a code is sent;
 * the code step says where the code went, with Change it; and an account
 * with no name is asked for one, skippably.
 */
test.describe('D-205: the sign-in sheet', () => {
  test.use({ storageState: SIGNED_OUT });
  const SHOTS = process.env['D205_SHOTS'];

  async function openSheet(page: Page): Promise<ReturnType<Page['locator']>> {
    await page.goto('/');
    await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Sign in' }).click();
    const sheet = page.locator('[data-sign-in-sheet]');
    await expect(sheet).toBeVisible();
    return sheet;
  }

  test('Send a new code keeps the page and the sheet, and says a new code is on its way', async ({ page }) => {
    const auth = await fakeAuth(page);
    const errors: string[] = [];
    page.on('pageerror', (error) => { errors.push(error.message); });
    const sheet = await openSheet(page);
    await sheet.getByLabel('Email').fill('user@example.test');
    await sheet.locator('[data-send-code]').click();
    await expect(sheet).toHaveAttribute('data-step', 'code');
    // The check's own box is on the code step too, so a new code never borrows the page.
    await expect(sheet.locator('[data-captcha]')).toHaveCount(1);
    await sheet.locator('[data-resend]').click();
    await expect(sheet.getByRole('status').filter({ hasText: 'A new code is on its way to user@example.test.' })).toBeVisible();
    await expect(sheet).toHaveAttribute('data-step', 'code');
    // The page behind is all still there.
    await expect(page.locator('.lp-header')).toBeVisible();
    await expect(page.locator('#root')).not.toBeEmpty();
    expect(auth.codesSentTo).toEqual(['user@example.test', 'user@example.test']);
    expect(errors).toEqual([]);
  });

  test('a likely typo is asked about before a code is sent, fixed in one tap or kept', async ({ page }) => {
    const auth = await fakeAuth(page);
    const sheet = await openSheet(page);
    await sheet.getByLabel('Email').fill('user@gmai.com');
    await sheet.locator('[data-send-code]').click();
    const question = sheet.locator('[data-email-suggestion]');
    await expect(question).toContainText('Did you mean user@gmail.com?');
    expect(auth.codesSentTo).toEqual([]);
    if (SHOTS !== undefined) await sheet.screenshot({ path: `${SHOTS}/sign-in-typo-suggestion.png` });
    await question.locator('[data-use-suggestion]').click();
    await expect(sheet).toHaveAttribute('data-step', 'code');
    await expect(sheet.locator('[data-code-sent-to]')).toHaveText('user@gmail.com');
    expect(auth.codesSentTo).toEqual(['user@gmail.com']);

    // Wrong address? Change it: back to the address, and keeping it as typed sends it as typed.
    await sheet.locator('[data-change-email]').click();
    await expect(sheet).toHaveAttribute('data-step', 'start');
    await sheet.getByLabel('Email').fill('user@gmai.com');
    await sheet.locator('[data-send-code]').click();
    await sheet.locator('[data-keep-email]').click();
    await expect(sheet.locator('[data-code-sent-to]')).toHaveText('user@gmai.com');
    expect(auth.codesSentTo).toEqual(['user@gmail.com', 'user@gmai.com']);
  });

  test('an address with no likely typo goes straight to the code', async ({ page }) => {
    const auth = await fakeAuth(page);
    const sheet = await openSheet(page);
    await sheet.getByLabel('Email').fill('user@example.test');
    await sheet.locator('[data-send-code]').click();
    await expect(sheet).toHaveAttribute('data-step', 'code');
    await expect(sheet.locator('[data-email-suggestion]')).toHaveCount(0);
    await expect(sheet).toContainText('Wrong address? Change it');
    expect(auth.codesSentTo).toEqual(['user@example.test']);
  });

  test('a new account with no name is asked what to call it, and the name is saved', async ({ page }) => {
    await fakeAuth(page);
    const saved: unknown[] = [];
    await page.route('**/api/account/profile', async (route) => {
      const body = route.request().postDataJSON() as { name: string };
      saved.push(body);
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, name: body.name.trim() }) });
    });
    const sheet = await openSheet(page);
    await sheet.getByLabel('Email').fill('user@example.test');
    await sheet.locator('[data-send-code]').click();
    await sheet.getByLabel('Code').fill(FAKE_CODE);
    await sheet.locator('[data-verify-code]').click();
    await expect(sheet).toHaveAttribute('data-step', 'name');
    await expect(sheet.getByRole('heading', { name: 'What should we call you?' })).toBeVisible();
    if (SHOTS !== undefined) await sheet.screenshot({ path: `${SHOTS}/sign-in-name-step.png` });
    // Asked for nothing: said, not saved.
    await sheet.locator('[data-name-step-save]').click();
    await expect(sheet.locator('[data-name-step-error]')).toHaveText('Type your name.');
    await sheet.getByLabel('Your name').fill('  Grace Example ');
    await sheet.locator('[data-name-step-save]').click();
    await expect(sheet).toHaveCount(0);
    expect(saved).toEqual([{ name: 'Grace Example' }]);
    await studioOpen(page);
  });

  test('the name step can be skipped, and closing it keeps the person signed in', async ({ page }) => {
    await fakeAuth(page);
    const sheet = await openSheet(page);
    await sheet.getByLabel('Email').fill('user@example.test');
    await sheet.locator('[data-send-code]').click();
    await sheet.getByLabel('Code').fill(FAKE_CODE);
    await sheet.locator('[data-verify-code]').click();
    await expect(sheet).toHaveAttribute('data-step', 'name');
    await sheet.getByRole('button', { name: 'Close' }).click();
    await expect(sheet).toHaveCount(0);
    await studioOpen(page);
    expect(await session(page)).not.toBeNull();
  });
});
