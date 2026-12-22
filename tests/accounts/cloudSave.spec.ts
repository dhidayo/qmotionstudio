import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { SIGNED_OUT_STORAGE, seededState } from '../support/storage';
import { ORIGIN, asNewVisitor, openStudio, signInByApi, uniqueEmail } from './helpers';

/*
 * Cloud save (D-195), the owner's gate: "a project made on a phone opens on a
 * laptop". One account, two browsers that share nothing but the account: a
 * phone makes a project with a photo of its own, and a computer opens it from
 * Find a design, photo and all.
 */

const DESIGN = '/studio?template=pop-float&aspect=1:1&frozen=1500';
const SHOTS = process.env['CLOUD_SHOTS'];

async function context(browser: Browser, phone: boolean): Promise<BrowserContext> {
  const made = await browser.newContext({
    baseURL: ORIGIN,
    storageState: seededState(SIGNED_OUT_STORAGE, ORIGIN),
    serviceWorkers: 'block',
    deviceScaleFactor: 2,
    ...(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 800 } }),
  });
  await asNewVisitor(made);
  return made;
}

/** A plain JPEG in one strong colour, as a phone's library hands one over. */
async function jpeg(page: Page, colour: string): Promise<{ name: string; mimeType: string; buffer: Buffer }> {
  const base64 = await page.evaluate((fill) => {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 480;
    const cx = canvas.getContext('2d');
    if (!cx) throw new Error('no context');
    cx.fillStyle = fill;
    cx.fillRect(0, 0, 640, 480);
    return canvas.toDataURL('image/jpeg', 0.92).split(',')[1] ?? '';
  }, colour);
  return { name: 'IMG_0420.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(base64, 'base64') };
}

/** How many of the picture's pixels are the photo's pink: the photo is drawn, not a sample. */
function pinkPixels(page: Page): Promise<number> {
  return page.evaluate(() => {
    const canvas = [...document.querySelectorAll('canvas')].sort((a, b) => b.width * b.height - a.width * a.height)[0];
    if (!canvas) return 0;
    const copy = document.createElement('canvas');
    copy.width = canvas.width;
    copy.height = canvas.height;
    const cx = copy.getContext('2d');
    if (!cx) return 0;
    cx.drawImage(canvas, 0, 0);
    const data = cx.getImageData(0, 0, copy.width, copy.height).data;
    let count = 0;
    for (let i = 0; i < data.length; i += 4) {
      const [r = 0, g = 0, b = 0] = [data[i], data[i + 1], data[i + 2]];
      if (r > 200 && g < 90 && b > 50 && b < 130) count += 1;
    }
    return count;
  });
}

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS !== undefined) await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

test('a project made on a phone opens on a laptop, with the same photo', async ({ browser }) => {
  test.setTimeout(180_000);
  const email = uniqueEmail('cloud');
  const name = `Market stall ${Date.now().toString(36)}`;

  // The phone: signed in, a project named and given a photo of its own.
  const phoneContext = await context(browser, true);
  const phone = await phoneContext.newPage();
  await phone.goto('/');
  await signInByApi(phone, email);
  await openStudio(phone, DESIGN);
  await phone.locator('[data-phone-menu]').click();
  const nameField = phone.getByLabel('Name', { exact: true });
  await nameField.fill(name);
  await nameField.press('Enter');
  await phone.keyboard.press('Escape');
  await phone.getByLabel('Add your photos').first().setInputFiles(await jpeg(phone, '#ff2d55'));
  await expect.poll(() => pinkPixels(phone), { timeout: 20_000 }).toBeGreaterThan(500);
  // The account has it: the status says so, and the server lists it.
  await expect.poll(async () => {
    const listed = await (await phone.request.get('/api/cloud/projects')).json() as { projects: { name: string }[] };
    return listed.projects.map((p) => p.name);
  }, { timeout: 40_000 }).toContain(name);
  await expect(phone.locator('[data-cloud-state="saved"]')).toContainText('Saved to your account', { timeout: 20_000 });
  const usage = await (await phone.request.get('/api/cloud/usage')).json() as { usedBytes: number; limitBytes: number };
  expect(usage.usedBytes).toBeGreaterThan(1000);
  await shot(phone, 'gate-phone');

  // The computer: nothing on it but the account.
  const laptopContext = await context(browser, false);
  const laptop = await laptopContext.newPage();
  await laptop.goto('/');
  await signInByApi(laptop, email);
  await openStudio(laptop, '/studio?template=pop-float&aspect=1:1&frozen=1500');
  expect(await pinkPixels(laptop)).toBeLessThan(100);
  // Found with Find a design (D-222): the account's design, said to be there, opens from it.
  await laptop.locator('[data-app-menu]').click();
  await laptop.getByRole('menuitem', { name: /^Find a design/ }).click();
  const dialog = laptop.getByRole('dialog', { name: 'Find a design' });
  const row = dialog.getByRole('option', { name: new RegExp(name) });
  await expect(row).toBeVisible({ timeout: 20_000 });
  await expect(row).toContainText('In your account');
  await shot(laptop, 'gate-laptop-projects');
  await row.click();
  await expect(dialog).toHaveCount(0, { timeout: 30_000 });
  await expect(laptop.locator('[data-project-title]')).toHaveText(name);
  // The same photo, downloaded from the account and drawn.
  await expect.poll(() => pinkPixels(laptop), { timeout: 20_000 }).toBeGreaterThan(500);
  await shot(laptop, 'gate-laptop-opened');

  // Now on both: the laptop's Manage designs says so.
  await laptop.locator('[data-app-menu]').click();
  await laptop.getByRole('menuitem', { name: /^Find a design/ }).click();
  await dialog.getByRole('option', { name: /^Manage designs/ }).click();
  const manage = laptop.getByRole('dialog', { name: 'Manage designs' });
  const both = manage.locator('li').filter({ has: laptop.locator('[data-where="both"]') });
  await expect(both).toHaveCount(1, { timeout: 20_000 });
  await expect(both.getByLabel('Design name')).toHaveValue(name);
  await manage.getByRole('button', { name: 'Close Manage designs' }).click();

  await phoneContext.close();
  await laptopContext.close();
});

test('signed out, the studio shows no account status and sends nothing', async ({ page, context: own }) => {
  await asNewVisitor(own);
  const calls: string[] = [];
  page.on('request', (request) => { if (request.url().includes('/api/cloud')) calls.push(request.url()); });
  await openStudio(page, DESIGN);
  await page.getByRole('button', { name: 'Rename design' }).or(page.locator('[data-project-title]')).first().click();
  await page.keyboard.type(' edited');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(3500);
  await expect(page.locator('[data-cloud-state]')).toHaveCount(0);
  expect(calls).toEqual([]);
});
