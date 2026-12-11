import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { BRAND } from '../../src/brand';

/**
 * Brand kits (D-196): a logo, colours and fonts saved once and put on any
 * design — made, applied, undone, carried to another device as a file, kept
 * to the plan's number, and the same on a phone as on a computer.
 */

const LOGO = readFileSync(new URL('../../public/brand-mark.png', import.meta.url));
const IMAGE = '/?template=type-typewriter&aspect=1:1';
const VIDEO = '/?template=story-big-news&aspect=9:16';
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa'];

test.describe.configure({ timeout: 90_000 });

async function open(page: Page, url: string): Promise<void> {
  await page.goto(url);
  await page.waitForSelector('canvas');
  await page.waitForTimeout(1_200);
}

const kits = (page: Page): Locator => page.getByRole('dialog', { name: 'Brand kits' });

/** A kit made from scratch in the Brand kits window: a dark green ground, Georgia headings, a logo and a handle. */
async function makeKit(page: Page, tap = false): Promise<void> {
  const press = (locator: Locator): Promise<void> => (tap ? locator.tap() : locator.click());
  await press(page.getByRole('button', { name: 'Brand kits…' }));
  const window = kits(page);
  await expect(window.locator('[data-kits-empty]')).toBeVisible();
  await press(window.getByRole('button', { name: 'Create a kit' }));
  await window.getByLabel('Name').fill('Acme');
  await window.getByLabel('Colour 1', { exact: true }).fill('#0b3d2e');
  await window.getByLabel('Colour 2', { exact: true }).fill('#f4efe6');
  await window.getByLabel('Headings').selectOption({ label: 'Georgia' });
  await window.getByLabel('Handle or watermark').fill('@acme');
  await window.getByLabel('Choose a logo').setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: LOGO });
  await expect(window.getByRole('img', { name: 'Acme logo' })).toBeVisible();
  await expect(window.getByRole('button', { name: 'Acme', exact: true })).toHaveAttribute('aria-pressed', 'true');
}

type Handle = { __motionStudio: { editor: { getState: () => { project: { scenes: { inputs: { look: { palette: { bg: string } } } }[] } } } } };

/** The open design's background colour, read from the document through the development handle. */
function ground(page: Page): Promise<string | undefined> {
  return page.evaluate(() => (globalThis as unknown as Handle).__motionStudio.editor.getState().project.scenes[0]?.inputs.look.palette.bg);
}

async function axeClean(page: Page, selector: string): Promise<void> {
  const { violations } = await new AxeBuilder({ page }).include(selector).withTags(AXE_TAGS).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
}

test.describe('on a computer', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('a kit is made, put on the design in one step, and taken off by one undo', async ({ page }) => {
    await open(page, IMAGE);
    await page.getByRole('tab', { name: 'Style' }).click();
    const background = page.getByLabel('Background', { exact: true });
    const before = await background.inputValue();

    await makeKit(page);
    await kits(page).getByRole('button', { name: 'Apply to this design' }).click();
    await expect(kits(page)).toHaveCount(0);
    await expect.poll(() => background.inputValue()).toBe('#0b3d2e');
    // The logo is on, with the handle as its lockup.
    await expect(page.locator('[data-logo-section]')).toBeVisible();

    await page.getByRole('button', { name: /^Undo Apply brand kit/ }).click();
    await expect.poll(() => background.inputValue()).toBe(before);

    // The Style tab's own button does the same.
    await page.locator('[data-brand-kit-section]').getByRole('button', { name: 'Apply brand kit to this design' }).click();
    await expect.poll(() => background.inputValue()).toBe('#0b3d2e');

    // Kept on this device.
    await page.reload();
    await page.waitForSelector('canvas');
    await page.getByRole('tab', { name: 'Style' }).click();
    await expect(page.locator('[data-brand-kit-section]')).toContainText('Acme');
  });

  test('a video takes the kit on every scene at once', async ({ page }) => {
    await open(page, VIDEO);
    await page.getByRole('tab', { name: 'Style' }).click();
    await makeKit(page);
    await kits(page).getByRole('button', { name: /^Apply to all \d+ scenes$/ }).click();
    const background = page.getByLabel('Background', { exact: true });
    await expect.poll(() => background.inputValue()).toBe('#0b3d2e');
    await page.locator('[data-scene-clip="2"]').click();
    await expect.poll(() => background.inputValue()).toBe('#0b3d2e');
  });

  test('Free keeps one kit; Pro keeps more', async ({ page }) => {
    test.skip(process.env['PW_PROD'] === '1', 'Reaches Pro through the development switch, which the public build does not have (D-093).');
    await open(page, IMAGE);
    await page.getByRole('tab', { name: 'Style' }).click();
    await makeKit(page);
    const window = kits(page);
    await expect(window).toContainText('1 of 1 on Free');
    await window.getByRole('button', { name: '+ New kit' }).click();
    await expect(window.getByRole('alert')).toContainText('Free keeps one brand kit');
    await window.getByRole('button', { name: 'Go Pro' }).click();
    await window.getByRole('button', { name: '+ New kit' }).click();
    await expect(window.getByRole('button', { name: 'Brand 2' })).toHaveAttribute('aria-pressed', 'true');
  });

  test('a kit goes to a file and comes back from it', async ({ page }) => {
    await open(page, IMAGE);
    await page.getByRole('tab', { name: 'Style' }).click();
    await makeKit(page);
    const window = kits(page);
    const download = page.waitForEvent('download');
    await window.getByRole('button', { name: 'Save as file' }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe(`acme${BRAND.kitFile.extension}`);
    const path = await file.path();

    await window.getByRole('button', { name: 'Delete kit' }).click();
    await window.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(window.locator('[data-kits-empty]')).toBeVisible();

    await window.getByLabel('Import a brand kit file').setInputFiles(path);
    await expect(window.getByRole('button', { name: 'Acme', exact: true })).toBeVisible();
    await expect(window.getByRole('img', { name: 'Acme logo' })).toBeVisible();
    await expect(window.getByLabel('Headings')).toHaveValue('sys:georgia');

    // Anything else is refused with a reason.
    await window.getByRole('button', { name: 'Delete kit' }).click();
    await window.getByRole('button', { name: 'Delete', exact: true }).click();
    await window.getByLabel('Import a brand kit file').setInputFiles({ name: `x${BRAND.kitFile.extension}`, mimeType: 'application/json', buffer: Buffer.from('{"format":"nope"}') });
    await expect(window.getByRole('alert')).toContainText(`not a ${BRAND.name} brand kit`);
  });

  test('new designs can start in the kit', async ({ page }) => {
    await open(page, IMAGE);
    await page.getByRole('tab', { name: 'Style' }).click();
    await makeKit(page);
    await kits(page).getByRole('switch', { name: 'Start new designs with this kit' }).click();
    await kits(page).getByRole('button', { name: 'Close brand kits' }).click();
    await page.locator('[data-design-card="type-mask-wipe"]').click();
    const background = page.getByLabel('Background', { exact: true });
    await expect.poll(() => background.inputValue()).toBe('#0b3d2e');
    // One undo takes back the design and the kit together.
    await page.getByRole('button', { name: /^Undo Change template/ }).click();
    await expect.poll(() => background.inputValue()).not.toBe('#0b3d2e');
  });

  for (const theme of ['light', 'dark'] as const) {
    test(`the Brand kits window is clean to axe in the ${theme} theme`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme });
      await page.addInitScript((t) => { localStorage.setItem('ms.theme', t); }, theme);
      await open(page, IMAGE);
      await page.getByRole('tab', { name: 'Style' }).click();
      await axeClean(page, '[data-brand-kit-section]');
      await page.getByRole('button', { name: 'Brand kits…' }).click();
      await expect(kits(page).locator('[data-kits-empty]')).toBeVisible();
      await axeClean(page, '[data-brand-kits]');
      await kits(page).getByRole('button', { name: 'Create a kit' }).click();
      await expect(kits(page).locator('[data-kit-editor]')).toBeVisible();
      await axeClean(page, '[data-brand-kits]');
    });
  }

  test('the window keeps the keyboard inside, and gives it back when it closes', async ({ page }) => {
    await open(page, IMAGE);
    await page.getByRole('tab', { name: 'Style' }).click();
    const opener = page.getByRole('button', { name: 'Brand kits…' });
    await opener.click();
    await expect(kits(page)).toBeVisible();
    const inside = (): Promise<boolean> => page.evaluate(() => document.activeElement?.closest('[data-brand-kits]') !== null);
    await expect.poll(inside).toBe(true);
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press('Tab');
      expect(await inside()).toBe(true);
    }
    await page.keyboard.press('Escape');
    await expect(kits(page)).toHaveCount(0);
    await expect(opener).toBeFocused();
  });
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('a kit is made in a sheet, applied, and undone', async ({ page }) => {
    test.skip(process.env['PW_PROD'] === '1', 'Reads the dev-only editor handle, which the production build rightly omits.');
    await open(page, '/?template=pop-float&aspect=1:1&frozen=3000');
    await page.waitForTimeout(1_300);
    const styleButton = page.locator('[data-phone-toolbar="main"]').getByRole('button', { name: 'Style', exact: true });
    await styleButton.tap();
    const style = page.getByRole('dialog', { name: 'Style' });
    const bar = style.getByRole('button', { name: 'Brand kit', exact: true });
    if ((await bar.getAttribute('aria-expanded')) === 'false') await bar.tap();
    await makeKit(page, true);

    // A sheet from the bottom, its controls big enough to tap, and nothing wider than the phone.
    const sheet = await kits(page).locator('.ui-picker').boundingBox();
    expect(sheet && Math.round(sheet.y + sheet.height)).toBeGreaterThanOrEqual(843);
    for (const name of ['Close brand kits', 'Apply to this design', '+ Add colour']) {
      const box = await kits(page).getByRole('button', { name }).boundingBox();
      expect(box?.height ?? 0, name).toBeGreaterThanOrEqual(44);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);

    const before = await ground(page);
    await kits(page).getByRole('button', { name: 'Apply to this design' }).tap();
    await expect(kits(page)).toHaveCount(0);
    await expect(page.getByRole('status').filter({ hasText: '“Acme” is on' })).toBeVisible();
    await expect.poll(() => ground(page)).toBe('#0b3d2e');

    // One undo, from the phone's top bar, takes it off.
    await style.getByRole('button', { name: 'Close style' }).tap();
    await page.getByRole('button', { name: 'Undo', exact: true }).tap();
    await expect.poll(() => ground(page)).toBe(before);
  });
});
