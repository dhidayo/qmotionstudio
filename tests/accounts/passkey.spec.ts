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
  // None yet: the row says so (D-192).
  await expect(menu.locator('[data-passkey-count]')).toHaveText('None yet');
  await menu.locator('[data-add-passkey]').click();
  // Saved: the menu says so in a live region, and lists it at once (D-192).
  await expect(menu.locator('[data-passkey-status]')).toHaveText(/^Passkey added\. You now have 1 passkey\./, { timeout: 15_000 });
  await expect(menu.locator('[data-passkey-status]')).toHaveAttribute('role', 'status');
  await expect(menu.locator('[data-passkey-count]')).toHaveText('1');
  await expect(menu.locator('[data-passkeys-toggle]')).toHaveAttribute('aria-expanded', 'true');
  await expect(menu.locator('[data-passkey-row]')).toHaveCount(1);
  // Named by the device and the day, as the browser says what it is.
  await expect(menu.locator('[data-passkey-name]')).toHaveText(/^(Windows PC|Mac|Linux computer), \d+ \w{3} \d{4}$/);
  await expect(menu.locator('[data-passkey-row]')).toContainText(/Added \d+ \w+ \d{4}/);
  // The authenticator holds one credential for this site.
  const { credentials } = await cdp.send('WebAuthn.getCredentials', { authenticatorId });
  expect(credentials).toHaveLength(1);
  expect(credentials[0]?.rpId).toBe('localhost');
  expect(credentials[0]?.isResidentCredential).toBe(true);

  // Adding it again on the same device says so plainly.
  await menu.locator('[data-add-passkey]').click();
  await expect(menu.locator('[data-passkey-problem]')).toHaveText(/already has a passkey/, { timeout: 15_000 });
  await expect(menu.locator('[data-passkey-row]')).toHaveCount(1);

  // Renamed, in the list at once and on the server.
  await menu.locator('[data-passkey-rename]').click();
  await expect(menu.locator('[data-passkey-name-field]')).toBeFocused();
  await menu.locator('[data-passkey-name-field]').fill('Work laptop');
  await menu.locator('[data-passkey-save]').click();
  await expect(menu.locator('[data-passkey-name]')).toHaveText('Work laptop');
  await expect(menu.locator('[data-passkey-status]')).toHaveText('Renamed to “Work laptop”.');
  const listed = await page.request.get('/api/auth/passkey/list-user-passkeys');
  expect((await listed.json() as { name: string }[]).map((p) => p.name)).toEqual(['Work laptop']);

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

test('removes a passkey after asking, and a non-admin never sees the admin console', async ({ page, context }) => {
  await asNewVisitor(context);
  const cdp = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
  await signInByApi(page, uniqueEmail('user'));
  await openStudio(page);
  const menu = await openAccountMenu(page);
  await expect(menu.locator('.ui-dialog-note').first()).toHaveText('Signed in');
  await expect(menu.locator('[data-admin-console-link]')).toHaveCount(0);
  await expect(menu.getByRole('link', { name: /Admin console/ })).toHaveCount(0);
  // And the console's API refuses this account outright.
  expect((await page.request.get('/api/admin/whoami')).status()).toBe(403);

  await menu.locator('[data-add-passkey]').click();
  await expect(menu.locator('[data-passkey-row]')).toHaveCount(1, { timeout: 15_000 });
  await menu.locator('[data-passkey-remove]').click();
  // Asked first; Keep it changes nothing.
  await expect(menu.locator('[data-passkey-keep]')).toBeFocused();
  await expect(menu.getByRole('group', { name: /^Remove / })).toContainText('You can still sign in with a code sent to your email.');
  await menu.locator('[data-passkey-keep]').click();
  await expect(menu.locator('[data-passkey-remove]')).toBeFocused();
  await menu.locator('[data-passkey-remove]').click();
  await menu.locator('[data-passkey-remove-confirm]').click();
  await expect(menu.locator('[data-passkey-row]')).toHaveCount(0);
  await expect(menu.locator('[data-passkey-status]')).toContainText('removed. You have no passkeys now');
  await expect(menu.locator('[data-passkey-count]')).toHaveText('None yet');
  const listed = await page.request.get('/api/auth/passkey/list-user-passkeys');
  expect(await listed.json()).toEqual([]);
});
