import { expect, test } from '@playwright/test';
import { asNewVisitor, openAccountMenu, openStudio, sessionOf, signInByApi, uniqueEmail } from './helpers';

/**
 * Passkeys (D-187), with Chromium's virtual authenticator standing in for
 * the device's own: added from the account menu while signed in, then used
 * to sign in with no email at all.
 */

test('adds a passkey from the account menu, then signs in with it', async ({ page, context }) => {
  await asNewVisitor(context);
  const cdp = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });

  const email = uniqueEmail('passkey');
  await signInByApi(page, email);
  const first = await sessionOf(page.request);
  await openStudio(page);
  let menu = await openAccountMenu(page);
  await menu.locator('[data-add-passkey]').click();
  // Saved: the toast says so, and the authenticator holds one credential for this site.
  await expect(page.getByText(/^Passkey added\./)).toBeVisible({ timeout: 15_000 });
  const { credentials } = await cdp.send('WebAuthn.getCredentials', { authenticatorId });
  expect(credentials).toHaveLength(1);
  expect(credentials[0]?.rpId).toBe('localhost');
  expect(credentials[0]?.isResidentCredential).toBe(true);

  // Out, then back in with the passkey alone.
  menu = page.getByRole('dialog', { name: 'Account' });
  if (!await menu.isVisible()) menu = await openAccountMenu(page);
  await menu.locator('[data-sign-out]').click();
  await menu.locator('[data-sign-out-confirm="sign-out"]').click();
  await expect(page).toHaveURL(/\/$/);
  expect(await sessionOf(page.request)).toBeNull();

  await openStudio(page);
  menu = await openAccountMenu(page);
  await menu.locator('[data-account-sign-in]').click();
  await page.locator('[data-sign-in-sheet] [data-passkey]').click();
  await expect(page.locator('[data-sign-in-sheet]')).toHaveCount(0, { timeout: 15_000 });
  const again = await sessionOf(page.request);
  expect(again?.user.id).toBe(first?.user.id);
  expect(again?.session.id).not.toBe(first?.session.id);
  await expect(page.getByRole('dialog', { name: 'Account' })).toContainText(email);
});
