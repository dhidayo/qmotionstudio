import { betterAuth, type BetterAuthOptions } from 'better-auth';
import { admin } from 'better-auth/plugins/admin';
import { defaultStatements } from 'better-auth/plugins/admin/access';
import { createAccessControl } from 'better-auth/plugins/access';
import { emailOTP } from 'better-auth/plugins/email-otp';
import { passkey } from '@better-auth/passkey';
import { roleFor, type Role } from './admin';
import { adminRecovery } from './adminRecovery';
import { signInMethodFor } from './adminSecurity';
import { recordAudit } from './audit';
import type { AppConfig } from './config';
import { deleteEverything } from './cloud/store';
import { forgetMessagesOf } from './messages/store';
import { deleteAvatarObject, forgetAvatarSource } from './account/routes';
import { forgetSocialOf } from './social/store';
import { importGooglePicture, type PictureFetch } from './account/googlePicture';
import type { D1Database, R2Bucket } from './env';
import type { EmailSender } from './email/send';
import { signInCodeEmail } from './email/templates';
import { BRAND } from '../src/brand';

/**
 * Accounts, with Better Auth (D-187).
 *
 * Signing in is by Google, by a six-digit code sent by email, or by a
 * passkey. There are no passwords: nothing to hash on a Worker's small share
 * of CPU, and nothing for people to reuse. Signing in with a code for an
 * address that has no account yet makes one; Google with an address that
 * already has one links the two, because Google vouches for the address.
 */

export const AUTH_BASE_PATH = '/api/auth';
/** How long an emailed code works. */
export const CODE_MINUTES = 10;
/** Wrong codes allowed before a code stops working and a new one is needed. */
export const CODE_ATTEMPTS = 3;
/** A session lasts this long without use; using it keeps it going, a day at a time. */
export const SESSION_DAYS = 30;
/**
 * Adding a passkey or deleting the account needs a sign-in this recent: a
 * fresh code or a passkey just now, not a phone left signed in for a month.
 */
export const FRESH_MINUTES = 10;

/**
 * The paths nobody may use (as well as the Worker's own list of the ones it
 * forwards, server/app.ts): every password route, since there are no
 * passwords, and the admin plugin's impersonation and role setting, since
 * admins come only from the `ADMIN_EMAILS` list.
 */
export const DISABLED_PATHS: readonly string[] = [
  '/sign-in/email',
  '/sign-up/email',
  '/change-password',
  '/set-password',
  '/verify-password',
  '/request-password-reset',
  '/reset-password',
  '/send-verification-email',
  '/verify-email',
  '/change-email',
  // The name and picture change through /api/account only (D-204), which checks both.
  '/update-user',
  '/link-social',
  '/delete-user/callback',
  '/email-otp/request-password-reset',
  '/email-otp/reset-password',
  '/forget-password/email-otp',
  '/email-otp/request-email-change',
  '/email-otp/change-email',
  '/email-otp/verify-email',
  '/admin/impersonate-user',
  '/admin/stop-impersonating',
  '/admin/set-role',
  '/admin/set-user-password',
  '/admin/create-user',
];

/**
 * What an admin may do through the admin plugin: see, ban and remove people
 * and their sessions. Not impersonate, not set passwords, not grant roles.
 */
const access = createAccessControl(defaultStatements);
const roles = {
  admin: access.newRole({ user: ['list', 'get', 'ban', 'delete', 'update'], session: ['list', 'revoke', 'delete'] }),
  user: access.newRole({ user: [], session: [] }),
};

export type AuthDeps = {
  readonly db: D1Database;
  /** Cloud save's media (D-195), deleted with the account. Absent until R2 is bound. */
  readonly media?: R2Bucket | undefined;
  readonly sender: EmailSender;
  readonly waitUntil: (promise: Promise<unknown>) => void;
  readonly log: (line: string) => void;
  /** The Worker's own fetch, for copying a Google picture (D-212); the global one when left out. */
  readonly fetch?: PictureFetch;
  /**
   * Posting to social media (D-226): withdraws each connected account's access
   * where the platform allows it and deletes the tokens, files and posts. Given
   * by server/app.ts, which holds the platforms' settings; without it the rows
   * and files are still deleted.
   */
  readonly forgetSocial?: (userId: string) => Promise<unknown>;
};

/**
 * After a Google sign-in, copies the Google picture as the person's own if
 * they have none yet (D-212). In the background, so signing in is not slowed;
 * a failure is logged as a plain reason only, never with an address.
 */
export function copyGooglePictureLater(deps: AuthDeps, userId: string, path: string | null | undefined): void {
  if (signInMethodFor(path) !== 'google') return;
  const fetcher: PictureFetch = deps.fetch ?? ((input, init) => fetch(input, init));
  deps.waitUntil(importGooglePicture({ db: deps.db, bucket: deps.media, fetch: fetcher, now: Date.now() }, userId).then((outcome) => {
    if (outcome !== 'imported' && outcome !== 'chosen' && outcome !== 'has-picture' && outcome !== 'no-picture') {
      deps.log(`Could not copy a Google picture: ${outcome}`);
    }
  }).catch(() => {
    deps.log('Could not copy a Google picture: unexpected error');
  }));
}

/** The headers Better Auth reads the person's IP address from, for its limits. */
export function ipHeaders(dev: boolean): string[] {
  // Cloudflare sets cf-connecting-ip itself. The development build also takes
  // a header of the test suite's, so each test can be a different visitor.
  return dev ? ['x-dev-client-ip', 'cf-connecting-ip'] : ['cf-connecting-ip'];
}

/**
 * Sets the stored role from the list, at each sign-in: granted when the
 * address is on it, taken away when it has left. Recorded in the audit log.
 */
export async function syncRole(db: D1Database, userId: string, admins: ReadonlySet<string>): Promise<Role | null> {
  const user = await db
    .prepare('SELECT email, emailVerified, role FROM user WHERE id = ?')
    .bind(userId)
    .first<{ email: string; emailVerified: number; role: string | null }>();
  if (user === null) return null;
  const role = roleFor({ email: user.email, emailVerified: user.emailVerified === 1 }, admins);
  const was: Role = user.role === 'admin' ? 'admin' : 'user';
  if (role !== was || user.role === null) {
    await db.prepare('UPDATE user SET role = ?, updatedAt = ? WHERE id = ?').bind(role, new Date().toISOString(), userId).run();
    if (role !== was) {
      await recordAudit(db, { action: role === 'admin' ? 'role.granted' : 'role.removed', targetType: 'user', targetId: userId, detail: { role } });
    }
  }
  return role;
}

/** When the account last signed in, for the admin console's list (D-189). */
export async function recordSignIn(db: D1Database, userId: string, now: number = Date.now()): Promise<void> {
  await db
    .prepare('INSERT INTO user_activity (user_id, last_sign_in_at) VALUES (?1, ?2) ON CONFLICT(user_id) DO UPDATE SET last_sign_in_at = ?2')
    .bind(userId, now)
    .run();
}

export function authOptions(config: AppConfig, deps: AuthDeps) {
  const hosts = config.origins.map((origin) => new URL(origin).host);
  return {
    appName: BRAND.name,
    basePath: AUTH_BASE_PATH,
    // One address in production; in development also Vite's, which forwards /api here.
    baseURL: config.origins.length === 1
      ? config.appUrl
      : { allowedHosts: hosts, fallback: config.appUrl, protocol: config.dev ? 'http' : 'https' },
    secret: config.secret,
    database: deps.db,
    trustedOrigins: [...config.origins],
    telemetry: { enabled: false },
    disabledPaths: [...DISABLED_PATHS],

    user: {
      additionalFields: {
        // The plan (D-187): set by orders and the admin console later, never by the person.
        plan: { type: 'string', required: false, defaultValue: 'free', input: false },
        planEndsAt: { type: 'date', required: false, input: false },
        // A team plan's size (D-189): set by the admin console, and by orders later (D-190).
        planSeats: { type: 'number', required: false, input: false },
      },
      deleteUser: {
        enabled: true,
        afterDelete: async (user) => {
          await recordAudit(deps.db, { action: 'account.deleted', actorId: user.id, targetType: 'user', targetId: user.id });
        },
      },
    },

    session: {
      additionalFields: {
        // How the session was signed in (D-189): the admin console needs 'passkey'. Set by the hook below.
        signInMethod: { type: 'string', required: false, input: false },
      },
      expiresIn: SESSION_DAYS * 24 * 60 * 60,
      updateAge: 24 * 60 * 60,
      freshAge: FRESH_MINUTES * 60,
    },

    account: {
      accountLinking: { enabled: true, trustedProviders: ['google'] },
      encryptOAuthTokens: true,
    },

    verification: { storeIdentifier: 'hashed' },

    socialProviders: config.google === null ? {} : {
      google: {
        clientId: config.google.clientId,
        clientSecret: config.google.clientSecret,
        prompt: 'select_account',
      },
      // Apple comes later (D-187): its block goes here, and its callback into the Worker's list.
    },

    plugins: [
      emailOTP({
        otpLength: 6,
        expiresIn: CODE_MINUTES * 60,
        allowedAttempts: CODE_ATTEMPTS,
        storeOTP: 'hashed',
        sendVerificationOTP: ({ email, otp, type }) => {
          // Only sign-in codes exist here; the other kinds' routes are switched off.
          if (type !== 'sign-in') return Promise.resolve();
          // Not awaited, so the answer takes the same time whether or not the address has an account.
          deps.waitUntil(deps.sender.send(signInCodeEmail(email, otp, CODE_MINUTES)).catch((error: unknown) => {
            deps.log(`Could not send a sign-in code: ${error instanceof Error ? error.message : 'unknown error'}`);
          }));
          return Promise.resolve();
        },
      }),
      passkey({
        rpID: config.rpId,
        rpName: BRAND.name,
        origin: [...config.origins],
      }),
      admin({
        defaultRole: 'user',
        adminRoles: ['admin'],
        ac: access,
        roles,
      }),
      adminRecovery(config, {
        ...deps,
        ipOf: (headers) => {
          for (const name of ipHeaders(config.dev)) {
            const value = headers?.get(name);
            if (value) return value;
          }
          return null;
        },
      }),
    ],

    databaseHooks: {
      // However an account goes (its owner, or an admin), what it kept online goes with it (D-195).
      user: {
        delete: {
          after: async (user) => {
            // The profile picture (D-204), if one was uploaded.
            await deleteAvatarObject(deps.media, (user as { image?: unknown }).image, user.id);
            await forgetAvatarSource(deps.db, user.id);
            const gone = await deleteEverything(deps.db, deps.media, user.id);
            // Team messages (D-206): read markers and settings go; their messages keep their place as "Deleted account".
            await forgetMessagesOf(deps.db, user.id, Date.now());
            // Connected social media accounts (D-226): access withdrawn where possible, tokens and files deleted.
            await (deps.forgetSocial ?? ((id: string) => forgetSocialOf({ db: deps.db, bucket: deps.media, settings: null, fetch: (input, init) => fetch(input, init) }, id)))(user.id);
            if (gone.projects > 0 || gone.media > 0) {
              await recordAudit(deps.db, {
                action: 'cloud.account-data.deleted', targetType: 'user', targetId: user.id,
                detail: { projects: gone.projects, media: gone.media, bytes: gone.bytes },
              });
            }
          },
        },
      },
      session: {
        create: {
          // Every sign-in, by any method, makes a session: the moment to check the list.
          // And the moment to record how: the endpoint that makes the session says (D-189).
          before: async (session, context) => {
            await syncRole(deps.db, session.userId, config.adminEmails);
            return { data: { ...session, signInMethod: signInMethodFor(context?.path) } };
          },
          // After, not before: a sign-in the admin plugin refuses (a suspended account) is not a sign-in (D-189).
          after: async (session, context) => {
            await recordSignIn(deps.db, session.userId);
            // A Google sign-in, and no picture of their own yet: copy the Google one, once (D-212).
            copyGooglePictureLater(deps, session.userId, context?.path);
          },
        },
      },
    },

    rateLimit: {
      enabled: true,
      // In D1: each request may land on a different Worker, so memory would forget.
      storage: 'database',
      window: 60,
      max: 60,
      customRules: {
        // Reading the session is not limited: it is every page load, and a write each time would cost D1's free allowance.
        '/get-session': false,
        '/ok': false,
        // Sending codes: five per IP address in ten minutes (and three per email address, server/limits.ts).
        '/email-otp/send-verification-otp': { window: 600, max: 5 },
        // Trying codes: ten per IP address in five minutes, on top of three tries per code.
        '/sign-in/email-otp': { window: 300, max: 10 },
        '/passkey/verify-authentication': { window: 60, max: 10 },
        '/sign-in/social': { window: 60, max: 10 },
        '/delete-user': { window: 600, max: 5 },
        // Recovery codes (D-189): ten tries an address an hour here, and five an admin (server/adminRecovery.ts).
        '/admin-recovery/sign-in': { window: 3600, max: 10 },
      },
    },

    advanced: {
      ipAddress: { ipAddressHeaders: ipHeaders(config.dev) },
      // Secure whenever the site is https; httpOnly and SameSite=Lax always.
      useSecureCookies: config.appUrl.startsWith('https://'),
      defaultCookieAttributes: { httpOnly: true, sameSite: 'lax', path: '/' },
      cookiePrefix: 'qms',
      backgroundTasks: { handler: deps.waitUntil },
      // The schema check costs queries at each Worker's first request: development only.
      database: { validateSchema: config.dev },
    },
  } satisfies BetterAuthOptions;
}

export function createAuth(config: AppConfig, deps: AuthDeps) {
  return betterAuth(authOptions(config, deps));
}

export type Auth = ReturnType<typeof createAuth>;
