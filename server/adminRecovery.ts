import type { BetterAuthPlugin } from 'better-auth';
import { APIError, createAuthEndpoint, sessionMiddleware } from 'better-auth/api';
import { setSessionCookie } from 'better-auth/cookies';
import { isAdmin } from './admin';
import { recordAudit } from './audit';
import type { AppConfig } from './config';
import type { D1Database } from './env';
import type { EmailSender } from './email/send';
import { RECOVERY_SIGN_IN_PATH, adminSecurityEmail, useRecoveryCode } from './adminSecurity';
import { API_LIMITS, takeApiAllowance } from './rateLimit';

/**
 * Signing in to the admin console with a recovery code (D-189, the owner's
 * addition), as a small Better Auth plugin so the session it makes is an
 * ordinary one, with its cookie set the ordinary way.
 *
 * Only for an admin who is already signed in by another way, and strictly
 * limited: a few tries an hour for the account and for the address it comes
 * from (server/rateLimit.ts), on top of Better Auth's own limit on the path.
 * A right code is spent, the old session ends, and the new one is marked
 * `recovery`: it can reach the console only to add a new passkey.
 */
export function adminRecovery(config: AppConfig, deps: {
  readonly db: D1Database;
  readonly sender: EmailSender;
  readonly waitUntil: (promise: Promise<unknown>) => void;
  readonly log: (line: string) => void;
  /** The caller's address, as Better Auth reads it (server/auth.ts). */
  readonly ipOf: (headers: Headers | undefined) => string | null;
}): BetterAuthPlugin {
  return {
    id: 'admin-recovery',
    endpoints: {
      adminRecoverySignIn: createAuthEndpoint(RECOVERY_SIGN_IN_PATH, { method: 'POST', use: [sessionMiddleware] }, async (ctx) => {
        const { session, user } = ctx.context.session;
        const typed = (ctx.body as { code?: unknown } | undefined)?.code;
        const refused = (): APIError => new APIError('FORBIDDEN', { code: 'RECOVERY_CODE_REFUSED', message: 'That recovery code does not work.' });
        if (!isAdmin(user as typeof user & { role?: string | null }, config.adminEmails)) throw refused();

        const now = Date.now();
        const ip = deps.ipOf(ctx.request?.headers ?? ctx.headers) ?? 'unknown';
        for (const [limit, who] of [[API_LIMITS.recoveryCodeAccount, user.id], [API_LIMITS.recoveryCodeIp, ip]] as const) {
          const verdict = await takeApiAllowance(deps.db, limit, who, now);
          if (!verdict.allowed) {
            throw new APIError('TOO_MANY_REQUESTS', { code: 'TOO_MANY_REQUESTS', message: 'Too many tries. Wait an hour, then try again.' });
          }
        }
        if (typeof typed !== 'string' || !await useRecoveryCode(deps.db, config.secret, user.id, typed, now)) {
          await recordAudit(deps.db, { action: 'admin.recovery-code.refused', actorId: user.id, targetType: 'user', targetId: user.id, ip }, now);
          throw refused();
        }

        const made = await ctx.context.internalAdapter.createSession(user.id);
        await ctx.context.internalAdapter.deleteSession(session.token);
        await setSessionCookie(ctx, { session: made, user });
        await recordAudit(deps.db, { action: 'admin.recovery-code.used', actorId: user.id, targetType: 'user', targetId: user.id, ip }, now);
        deps.waitUntil(deps.sender.send(adminSecurityEmail(user.email, 'recovery-code-used', now)).catch((error: unknown) => {
          deps.log(`Could not send a security email: ${error instanceof Error ? error.message : 'unknown error'}`);
        }));
        return ctx.json({ ok: true });
      }),
    },
  };
}
