import { readSignInMethod } from './adminSecurity';

/**
 * The platform admin (D-187).
 *
 * The owner: admins are the email addresses in the `ADMIN_EMAILS` secret,
 * and an address gets the admin role when it signs in, and loses it when it
 * leaves the list. Nothing in the app can make an admin: the admin plugin's
 * own "set role" is switched off (server/auth.ts), so the list is the one
 * source.
 *
 * Only a verified address counts. Every way in verifies it (an emailed code
 * proves the inbox, Google says so, a passkey belongs to an account already
 * verified), but the rule says it anyway, so a future sign-in method that did
 * not could never grant admin by typing someone's address.
 */

export type Role = 'admin' | 'user';

/** "a@x.test, B@x.test" → {a@x.test, b@x.test}. Anything without an @ is ignored. */
export function parseAdminEmails(list: string | undefined): ReadonlySet<string> {
  return new Set(
    (list ?? '')
      .split(',')
      .map((value) => value.trim().toLowerCase())
      .filter((value) => /^[^@\s]+@[^@\s]+$/.test(value)),
  );
}

export function roleFor(user: { readonly email: string; readonly emailVerified: boolean }, admins: ReadonlySet<string>): Role {
  return user.emailVerified && admins.has(user.email.trim().toLowerCase()) ? 'admin' : 'user';
}

export type SessionUser = {
  readonly id: string;
  readonly email: string;
  readonly emailVerified: boolean;
  readonly role?: string | null | undefined;
};

/**
 * Admin now: the stored role says so and the list still does. The stored role
 * is only refreshed at sign-in, so an address taken off the list loses admin
 * at once here, not at its next sign-in.
 */
export function isAdmin(user: SessionUser, admins: ReadonlySet<string>): boolean {
  return user.role === 'admin' && roleFor(user, admins) === 'admin';
}

/** A refusal, as the answer the Worker sends. */
export class Refusal extends Error {
  constructor(readonly status: 401 | 403, message: string, readonly code: string = status === 401 ? 'UNAUTHORIZED' : 'FORBIDDEN') {
    super(message);
  }
}

/** An admin signed in another way than with a passkey: the console says how to fix it (D-189). */
export const PASSKEY_REQUIRED = 'PASSKEY_REQUIRED';
/** An admin in by a recovery code: nothing until a new passkey is added (D-189). */
export const NEW_PASSKEY_REQUIRED = 'NEW_PASSKEY_REQUIRED';

/**
 * The server-side guard for anything only an admin may do (D-188 to D-190
 * build on it): no session is 401, a session that is not admin is 403.
 *
 * And, since the owner's addition to D-189, an admin's session must have been
 * signed in with a passkey: one started by an emailed code or Google is 403
 * `PASSKEY_REQUIRED`. A session from a recovery code is 403
 * `NEW_PASSKEY_REQUIRED`, except where the caller lets it through (the
 * console's "who am I", so it can ask for a new passkey).
 */
export function requireAdmin<U extends SessionUser>(
  session: { readonly user: U; readonly session?: { readonly signInMethod?: unknown } } | null,
  admins: ReadonlySet<string>,
  options: { readonly allowRecovery?: boolean } = {},
): U {
  if (session === null) throw new Refusal(401, 'Sign in first.');
  if (!isAdmin(session.user, admins)) throw new Refusal(403, 'Only an admin can do that.');
  const method = readSignInMethod(session.session);
  if (method === 'recovery') {
    if (options.allowRecovery === true) return session.user;
    throw new Refusal(403, 'Add a new passkey first, then sign in with it.', NEW_PASSKEY_REQUIRED);
  }
  if (method !== 'passkey') throw new Refusal(403, 'The admin console needs a passkey. Sign in with your passkey.', PASSKEY_REQUIRED);
  return session.user;
}
