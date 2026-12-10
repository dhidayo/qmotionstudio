import { mkdirSync, readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { DEFAULT_CATALOGUE } from '../../src/plans/catalogue';
import { parseOpenErApi } from '../../server/plans/rates';

/**
 * The pricing page, `/pricing` (D-188), and the order form `/order` (D-190).
 *
 * The plans API is not part of the dev server: without it the page shows
 * the default prices in US dollars only, as it will before the accounts
 * service is deployed. With it, the API's answer is played back from a
 * recorded exchange-rate fixture; nothing reaches the network.
 *
 * `PRICING_REVIEW=1` also saves the screenshots for review in review/.
 */

const FIXTURE: unknown = JSON.parse(readFileSync(new URL('../fixtures/open-er-api-usd.json', import.meta.url), 'utf8'));
const FETCHED = Date.parse('2026-12-09T06:00:00Z');
const RATES = parseOpenErApi(FIXTURE, FETCHED);
const SIGNED_OUT = { cookies: [], origins: [] };
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const REVIEW = process.env['PRICING_REVIEW'] === '1';

async function withRates(page: Page): Promise<void> {
  await page.route('**/api/plans', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ catalogue: DEFAULT_CATALOGUE, rates: RATES, ratesStale: false, attribution: { text: 'Rates by ExchangeRate-API', href: 'https://www.exchangerate-api.com' } }),
  }));
}

async function openPricing(page: Page): Promise<void> {
  await page.goto('/pricing');
  await expect(page.locator('[data-pricing-loaded="true"]')).toBeAttached();
}

function card(page: Page, plan: 'free' | 'pro' | 'team'): ReturnType<Page['locator']> {
  return page.locator(`[data-plan="${plan}"]`);
}

async function shot(page: Page, name: string, fullPage = true): Promise<void> {
  if (!REVIEW) return;
  mkdirSync('review', { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `review/${name}.png`, fullPage });
}

test.describe('signed out', () => {
  test.use({ storageState: SIGNED_OUT });

  for (const [name, viewport] of [['desktop', DESKTOP], ['phone', PHONE]] as const) {
    test(`the page draws on a ${name}, with nowhere to scroll sideways, in US dollars without rates`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await openPricing(page);
      await expect(page).toHaveURL(/\/pricing$/);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Start free. Go Pro when you are ready.');
      for (const plan of ['Free', 'Pro', 'Team']) await expect(page.getByRole('heading', { level: 2, name: plan, exact: true })).toBeVisible();
      await expect(page.getByText('Prices in US dollars')).toBeVisible();
      await expect(page.locator('[data-currency]')).toHaveCount(0);
      await expect(card(page, 'pro').locator('[data-amount]').first()).toHaveText('$3.00');
      await expect(card(page, 'free').locator('[data-amount]').first()).toHaveText('$0.00');
      await expect(card(page, 'team').locator('[data-amount]').first()).toHaveText('$15.00');
      // Honest about what is not built yet.
      await expect(card(page, 'pro').getByText('Coming soon')).toHaveCount(4);
      await expect(card(page, 'team').getByText('Coming soon')).toHaveCount(5);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
      await expect(page.locator('[data-app-menu], [data-phone-menu]')).toHaveCount(0);
      await shot(page, `pricing-${name}-usd-monthly`);
    });

    test(`currencies and yearly billing on a ${name}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await withRates(page);
      await openPricing(page);
      const currency = page.getByLabel('Currency');
      await expect(currency).toHaveValue('USD');
      await currency.selectOption('NGN');
      // $3 × 1532.4417, in whole naira.
      await expect(card(page, 'pro').locator('[data-amount]').first()).toHaveText('₦4,597');
      await expect(card(page, 'pro').getByText('$3.00 in US dollars')).toBeVisible();
      await expect(page.locator('[data-rates-note]')).toContainText('Prices in other currencies are approximate and use today’s rate. The rate is fixed for 24 hours when you place an order.');
      await expect(page.locator('[data-rates-note]')).toContainText('Rates from 9 December 2026.');
      await expect(page.getByRole('link', { name: /Rates by ExchangeRate-API/ })).toHaveAttribute('href', 'https://www.exchangerate-api.com');
      await shot(page, `pricing-${name}-ngn-monthly`);

      await page.locator('label:has([data-billing="yearly"])').click();
      await expect(card(page, 'pro').locator('[data-amount]').first()).toHaveText('₦45,973');
      await expect(card(page, 'pro')).toContainText('a year');
      await expect(card(page, 'pro')).toContainText('You save about ₦9,195 against paying monthly.');
      await expect(card(page, 'team').locator('[data-per-person]')).toContainText('about ₦76,622 a person a year');
      await shot(page, `pricing-${name}-ngn-yearly`);

      await currency.selectOption('USD');
      await expect(card(page, 'pro').locator('[data-amount]').first()).toHaveText('$30.00');
      await expect(card(page, 'pro')).toContainText('You save $6.00 against paying monthly.');
      await expect(page.locator('[data-rates-note]')).not.toContainText('approximate');
      await shot(page, `pricing-${name}-usd-yearly`);

      // Remembered on this browser: the currency and the billing.
      await currency.selectOption('GBP');
      await page.reload();
      await expect(page.getByLabel('Currency')).toHaveValue('GBP');
      await expect(page.locator('[data-billing="yearly"]')).toBeChecked();
      await expect(card(page, 'pro').locator('[data-amount]').first()).toHaveText('£23.68');
    });

    test(`the team size on a ${name}: bundles, a price a person, and Custom`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await withRates(page);
      await openPricing(page);
      const team = card(page, 'team');
      const size = team.locator('[data-team-size]');
      await expect(size).toHaveAttribute('aria-expanded', 'false');
      await expect(team.locator('[data-per-person]')).toHaveText('$5.00 a person a month, for 3 people');
      await size.click();
      await expect(size).toHaveAttribute('aria-expanded', 'true');
      await expect(team.locator('[data-team-option]')).toHaveCount(6);
      await team.locator('[data-team-option="10"]').check();
      await expect(team.locator('[data-amount]').first()).toHaveText('$35.00');
      await expect(team.locator('[data-per-person]')).toHaveText('$3.50 a person a month, for 10 people');
      await expect(team).toContainText('250 GB cloud storage, shared');
      await team.locator('[data-team-option="10"]').scrollIntoViewIfNeeded();
      await shot(page, `pricing-${name}-team-selector-open`, false);

      // Arrow keys move along the sizes; Escape closes and puts focus back on the button.
      await team.locator('[data-team-option="10"]').focus();
      await page.keyboard.press('ArrowDown');
      await expect(team.locator('[data-amount]').first()).toHaveText('$55.00');
      await expect(team).toContainText('500 GB cloud storage, shared');
      await page.keyboard.press('Escape');
      await expect(size).toHaveAttribute('aria-expanded', 'false');
      await expect(size).toBeFocused();
      await expect(size).toContainText('20 people');

      await size.click();
      await team.locator('[data-team-option="50"]').check();
      await expect(team.locator('[data-amount]').first()).toHaveText('$100.00');
      await expect(team).toContainText('1.25 TB cloud storage, shared');
      await team.locator('[data-team-option="custom"]').check();
      await expect(team.locator('[data-amount]').first()).toHaveText('$2.00');
      await team.locator('[data-custom-seats]').fill('80');
      await expect(team.locator('[data-per-person]')).toContainText('80 people from $160.00 a month, with 25 GB each (2 TB shared)');
      await expect(team.locator('[data-order="custom"]')).toHaveAttribute('href', '/order?plan=team&billing=monthly&currency=USD&seats=80&custom=1');
    });
  }

  test('the visitor’s own currency by default, from the browser’s language', async ({ browser }) => {
    const context = await browser.newContext({ locale: 'en-NG', storageState: SIGNED_OUT });
    const page = await context.newPage();
    await withRates(page);
    await openPricing(page);
    await expect(page.getByLabel('Currency')).toHaveValue('NGN');
    await context.close();
  });

  test('Start 7-day free trial asks the visitor to sign in first, and starts nothing until they do', async ({ page }) => {
    let asked = false;
    await page.route('**/api/plans/trial', async (route) => { asked = true; await route.abort(); });
    await openPricing(page);
    await page.locator('[data-start-trial]').click();
    // D-187's sign-in sheet, on the pricing page; no trial is asked for while nobody is signed in.
    await expect(page.getByRole('dialog', { name: 'Sign in' })).toBeVisible();
    await expect(page.locator('[data-trial-result]')).toHaveCount(0);
    await expect(page).toHaveURL(/\/pricing$/);
    expect(asked).toBe(false);
  });

  test('Order Pro goes to the order form, with the choice', async ({ page }) => {
    await withRates(page);
    await openPricing(page);
    await page.getByLabel('Currency').selectOption('NGN');
    await page.locator('[data-billing="yearly"]').check({ force: true });
    await card(page, 'pro').locator('[data-order="pro"]').click();
    await expect(page).toHaveURL('/order?plan=pro&billing=yearly&currency=NGN');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your order');
    await expect(page.locator('[data-order-plan="pro"] input')).toBeChecked();
    await expect(page.locator('[data-order-billing="yearly"]')).toBeChecked();
    await expect(page.locator('[data-total-local]')).toHaveText('₦45,973');
    await expect(page.locator('[data-total-binding]')).toContainText('$30.00 a year in US dollars is the price you pay.');
  });

  test('a larger team than the list asks for a quote on the order form (D-190)', async ({ page }) => {
    await withRates(page);
    await page.goto('/order?plan=team&billing=monthly&currency=USD&seats=80&custom=1');
    await expect(page.locator('[data-custom-request]')).toContainText('You asked about a team of 80.');
    await expect(page.locator('[data-order-plan="team-50"] input')).toBeChecked();
    await expect(page.locator('[data-order-note]')).toHaveValue('We need a team of 80 people. Please send us a quote.');
  });

  test('the landing page links to the pricing page from its header, its pricing and its footer', async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await page.goto('/');
    await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Pricing' })).toHaveAttribute('href', '/pricing');
    await expect(page.getByRole('navigation', { name: 'Footer' }).getByRole('link', { name: 'Pricing' })).toHaveAttribute('href', '/pricing');
    await expect(page.locator('#pricing')).toContainText('$3.00 a month');
    await page.locator('[data-see-plans]').click();
    await expect(page).toHaveURL(/\/pricing$/);
    await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Pricing' })).toHaveAttribute('aria-current', 'page');
  });

  test('the questions open and close, by keyboard too', async ({ page }) => {
    await openPricing(page);
    const faq = page.locator('[data-faq] details');
    await expect(faq).toHaveCount(7);
    const first = faq.first();
    await first.locator('summary').focus();
    await page.keyboard.press('Enter');
    await expect(first).toHaveAttribute('open', '');
    await expect(first).toContainText('Each account, and each email address, can have one trial. There are no team trials.');
    await page.locator('[data-faq] summary').nth(3).click();
    await expect(page.getByText('Orders are confirmed by hand until online payment arrives.')).toBeVisible();
  });
});

test.describe('signed in', () => {
  test('the pricing page opens, not the studio, and a trial starts with one tap', async ({ page }) => {
    let posted = 0;
    await page.route('**/api/plans/trial', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      posted += 1;
      const startedAt = Date.parse('2026-12-09T12:00:00Z');
      return route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ trial: { state: 'active', canStart: false, startedAt, endsAt: startedAt + 7 * 86_400_000, daysLeft: 7, reminderDue: false } }),
      });
    });
    await openPricing(page);
    await expect(page).toHaveURL(/\/pricing$/);
    await page.locator('[data-start-trial]').click();
    await expect(page.locator('[data-trial-result="started"]')).toHaveText('Your Pro trial has started. It ends on Wednesday 16 December. Open the studio to use it.');
    await expect(page.locator('[data-start-trial]')).toBeDisabled();
    expect(posted).toBe(1);
  });

  test('says when the account has had its trial', async ({ page }) => {
    await page.route('**/api/plans/trial', (route) => route.fulfill({
      status: 409, contentType: 'application/json', body: JSON.stringify({ code: 'TRIAL_USED', message: 'This account has already had its free trial.' }),
    }));
    await openPricing(page);
    await page.locator('[data-start-trial]').click();
    await expect(page.locator('[data-trial-result="trial-used"]')).toHaveText('This account has already had its free trial. You can order Pro below.');
  });

  test('Export’s watermark note links to the plans, in a new tab', async ({ page }) => {
    await page.goto('/?template=pop-float&aspect=1:1&frozen=1500');
    await page.waitForSelector('canvas');
    await page.getByRole('button', { name: 'Export', exact: true }).first().click();
    const link = page.locator('[data-plans-link]');
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute('href', '/pricing');
    await expect(link).toHaveAttribute('target', '_blank');
  });

  for (const [name, viewport] of [['desktop', { width: 1366, height: 768 }], ['phone', PHONE]] as const) {
    test(`the trial’s day-5 notice in the studio on a ${name}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.goto('/?template=pop-float&aspect=1:1&frozen=1500');
      await page.waitForSelector('canvas');
      await expect(page.locator('[data-trial-reminder]')).toHaveCount(0);
      const endsAt = Date.now() + 2 * 86_400_000 - 60_000;
      await page.evaluate((end) => {
        (globalThis as unknown as { __motionStudio: { trial: { setStatus: (s: unknown) => void } } }).__motionStudio.trial.setStatus({
          state: 'active', canStart: false, startedAt: end - 7 * 86_400_000, endsAt: end, daysLeft: 2, reminderDue: true,
        });
      }, endsAt);
      const notice = page.getByRole('region', { name: 'Your Pro trial' });
      await expect(notice).toBeVisible();
      await expect(notice).toContainText('Your Pro trial ends in 2 days');
      await expect(notice).toContainText('After that your account goes back to Free by itself, and nothing is charged.');
      await expect(notice.getByRole('link', { name: /Order Pro/ })).toHaveAttribute('href', '/order?plan=pro&billing=monthly&from=trial');
      await shot(page, `trial-reminder-${name}`, false);
      await notice.getByRole('button', { name: 'Not now' }).click();
      await expect(notice).toHaveCount(0);
      // "Not now" holds for this trial.
      await page.reload();
      await page.waitForSelector('canvas');
      await page.evaluate((end) => {
        (globalThis as unknown as { __motionStudio: { trial: { setStatus: (s: unknown) => void } } }).__motionStudio.trial.setStatus({
          state: 'active', canStart: false, startedAt: end - 7 * 86_400_000, endsAt: end, daysLeft: 2, reminderDue: true,
        });
      }, endsAt);
      await expect(page.locator('[data-trial-reminder]')).toHaveCount(0);
    });
  }
});

test.describe('review screenshots', () => {
  test.skip(!REVIEW, 'Only with PRICING_REVIEW=1.');
  test.use({ storageState: SIGNED_OUT });

  for (const [name, viewport] of [['desktop', DESKTOP], ['phone', PHONE]] as const) {
    test(`the questions, open, on a ${name}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await withRates(page);
      await openPricing(page);
      for (const summary of await page.locator('[data-faq] summary').all()) await summary.click();
      await page.locator('#faq-title').scrollIntoViewIfNeeded();
      await shot(page, `pricing-${name}-faq`, false);
    });

    test(`the order form on a ${name}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await withRates(page);
      await page.goto('/order?plan=team&billing=monthly&currency=NGN&seats=10');
      await expect(page.locator('[data-order-plan="team-10"] input')).toBeChecked();
      await expect(page.locator('[data-order-summary]')).toBeVisible();
      await shot(page, `order-${name}`);
    });
  }
});
