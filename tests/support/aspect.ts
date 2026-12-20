import type { Locator, Page } from '@playwright/test';

/** The studio bar's frame shape (D-218): one box that opens the five shapes. */
export const aspectPicker = (page: Page): Locator => page.locator('[data-aspect-picker]');

/** Chooses a frame shape from the bar's box, as a person does: open it, press the shape. */
export async function chooseAspect(page: Page, aspect: string): Promise<void> {
  await aspectPicker(page).click();
  await page.locator(`[data-aspect-list] [data-aspect-option="${aspect}"]`).click();
}
