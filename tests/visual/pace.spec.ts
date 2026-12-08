import { expect, test, type Page } from '@playwright/test';

/**
 * Pace beside Play (D-183). The owner: "Transitions on the animated elements
 * are too fast … Can you please add a function to allow user define the
 * speed? Make it clear and make it easy for users to do this."
 *
 * One tap from Play: "Pace: Steady", then Calm, Steady or Lively, each saying
 * how long the video or design then plays, or a fine slider. A choice sets
 * every scene, changes the length shown and what plays, is one undo step, and
 * can be made from the keyboard alone.
 */

type Scene = { inputs: { look: { speed: number } } };
type Handle = {
  __motionStudio: {
    editor: { getState: () => { project: { scenes: Scene[] }; undo: () => void; dispatch: (a: unknown) => void; selectedScene: number } };
    actions: { setSpeed: (s: number) => unknown };
    clock: { timeMs: () => number; seek: (ms: number) => void; playing: () => boolean };
  };
};

const VIDEO = '/studio?template=social-weekend-recap&aspect=9:16';
const IMAGE = '/studio?template=hero-polaroid-drop&aspect=9:16';

async function open(page: Page, url: string): Promise<void> {
  await page.goto(url);
  await page.waitForSelector('canvas');
  await page.waitForTimeout(500);
}

const speeds = (page: Page): Promise<number[]> =>
  page.evaluate(() => (globalThis as unknown as Handle).__motionStudio.editor.getState().project.scenes.map((s) => s.inputs.look.speed));

/** "Plays in 20s" → 20000. */
const lengthOf = async (page: Page, pace: string): Promise<number> => {
  const text = await page.locator(`[data-pace-option="${pace}"] [data-pace-length]`).textContent();
  return Number(/([\d.]+)s/.exec(text ?? '')?.[1] ?? 0) * 1000;
};

test.describe('on a computer', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('a Video: Pace: Steady beside Play; Calm lengthens the film, plays longer, and is one undo step', async ({ page }) => {
    await open(page, VIDEO);
    const button = page.locator('[data-pace-button]');
    await expect(button).toHaveCount(1);
    await expect(button).toHaveAccessibleName('Pace: Steady');
    await expect(button).toContainText('Pace:');
    // Beside Play, on the same line.
    const play = await page.locator('[data-play-button]').first().boundingBox();
    const pace = await button.boundingBox();
    expect(Math.abs((play?.y ?? 0) + (play?.height ?? 0) / 2 - ((pace?.y ?? 0) + (pace?.height ?? 0) / 2))).toBeLessThan(4);

    await button.click();
    const window = page.getByRole('dialog', { name: 'Pace' });
    await expect(window).toBeVisible();
    await expect(window).toContainText('every scene of this video');
    const steady = await lengthOf(page, 'steady');
    const calm = await lengthOf(page, 'calm');
    const lively = await lengthOf(page, 'lively');
    expect(calm).toBeGreaterThan(steady * 1.3);
    expect(lively).toBeLessThan(steady / 1.3);
    await expect(page.getByRole('radio', { name: /Steady/ })).toBeChecked();

    await page.getByRole('radio', { name: /Calm/ }).check();
    await expect(button).toHaveAccessibleName('Pace: Calm');
    expect(new Set(await speeds(page))).toEqual(new Set([0.7]));
    await expect(window.locator('[data-pace-readout]')).toContainText(`plays in ${calm / 1000}s`);

    // What plays is the longer film: it runs on past where Steady would end.
    await page.evaluate((at) => { (globalThis as unknown as Handle).__motionStudio.clock.seek(at); }, steady - 300);
    await page.keyboard.press('Escape');
    await expect(window).toHaveCount(0);
    await page.locator('[data-play-button]').first().click();
    await page.waitForTimeout(900);
    const now = await page.evaluate(() => (globalThis as unknown as Handle).__motionStudio.clock.timeMs());
    expect(now).toBeGreaterThan(steady);

    // One undo step back to Steady.
    await page.evaluate(() => { (globalThis as unknown as Handle).__motionStudio.editor.getState().undo(); });
    await expect(button).toHaveAccessibleName('Pace: Steady');
    expect(new Set(await speeds(page))).toEqual(new Set([1]));
  });

  test('from the keyboard alone: open, choose Lively with the arrows, close and land back on the button', async ({ page }) => {
    await open(page, VIDEO);
    const button = page.locator('[data-pace-button]');
    await button.focus();
    await page.keyboard.press('Enter');
    const window = page.getByRole('dialog', { name: 'Pace' });
    await expect(window).toBeVisible();
    // Focus goes into the window, on the pace chosen.
    await expect.poll(() => window.evaluate((el) => el.contains(document.activeElement))).toBe(true);
    await expect(page.getByRole('radio', { name: /Steady/ })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('radio', { name: /Lively/ })).toBeChecked();
    await expect(button).toHaveAccessibleName('Pace: Lively');
    await page.keyboard.press('Escape');
    await expect(window).toHaveCount(0);
    await expect(button).toBeFocused();
  });

  test('scenes at different speeds read Mixed, and a choice sets them all', async ({ page }) => {
    await open(page, VIDEO);
    await page.evaluate(() => {
      const h = (globalThis as unknown as Handle).__motionStudio;
      h.editor.getState().dispatch(h.actions.setSpeed(2));
    });
    const button = page.locator('[data-pace-button]');
    await expect(button).toHaveAccessibleName('Pace: Mixed');
    await button.click();
    await expect(page.locator('[data-pace-mixed]')).toBeVisible();
    await page.getByRole('radio', { name: /Steady/ }).check();
    await expect(button).toHaveAccessibleName('Pace: Steady');
    expect(new Set(await speeds(page))).toEqual(new Set([1]));
  });

  test('the fine slider sets a Custom pace, and the Motion tab\'s Speed follows', async ({ page }) => {
    await open(page, IMAGE);
    const button = page.locator('[data-pace-button]');
    await button.click();
    await expect(page.getByRole('dialog', { name: 'Pace' })).toContainText('this design');
    const slider = page.locator('[data-pace-slider]');
    await slider.focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await expect(button).toHaveAccessibleName('Pace: Custom');
    expect(await speeds(page)).toEqual([1.1]);
    await page.keyboard.press('Escape');
    await page.getByRole('tab', { name: 'Effects' }).first().click();
    const speed = page.getByRole('slider', { name: 'Speed' });
    await expect(speed).toHaveValue('110');
  });
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  for (const [mode, url] of [['Video', VIDEO], ['Image', IMAGE]] as const) {
    test(`${mode}: a 44px Pace one tap from Play opens a sheet, and Lively shortens what plays`, async ({ page }) => {
      await open(page, url);
      const button = page.locator('[data-pace-button]');
      await expect(button).toHaveCount(1);
      await expect(button).toHaveAccessibleName('Pace: Steady');
      const box = await button.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      // Nothing on the line spills off the screen.
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
      await button.tap();
      const sheet = page.getByRole('dialog', { name: 'Pace' });
      await expect(sheet).toBeVisible();
      for (const pace of ['calm', 'steady', 'lively']) {
        const row = await page.locator(`[data-pace-option="${pace}"]`).boundingBox();
        expect(row?.height ?? 0).toBeGreaterThanOrEqual(44);
      }
      const steady = await lengthOf(page, 'steady');
      const lively = await lengthOf(page, 'lively');
      await page.locator('[data-pace-option="lively"]').tap();
      await expect(button).toHaveAccessibleName('Pace: Lively');
      await expect(page.locator('[data-pace-readout]')).toContainText(`plays in ${lively / 1000}s`);
      expect(lively).toBeLessThan(steady);
      expect(new Set(await speeds(page))).toEqual(new Set([1.4]));
    });
  }
});
