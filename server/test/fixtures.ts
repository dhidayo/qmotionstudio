import type { AppConfig } from '../config';
import type { AuthDeps } from '../auth';
import type { D1Database } from '../env';
import type { Email } from '../email/templates';

/** A development configuration, as `.dev.vars.example` gives it (D-187). */
export function testConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    dev: true,
    appUrl: 'http://localhost:8787',
    origins: ['http://localhost:8787'],
    rpId: 'localhost',
    emailFrom: 'Q Motion Studio <sign-in@example.test>',
    secret: 'local-development-only-secret-not-for-production',
    turnstileSecret: '1x0000000000000000000000000000000AA',
    adminEmails: new Set(['admin@example.test']),
    google: { clientId: 'local-development.apps.googleusercontent.com', clientSecret: 'local-development-google-secret' },
    resendApiKey: null,
    paymentDetails: {},
    ...overrides,
  };
}

/** Dependencies that keep the sent emails in a list and run background work at once. */
export function testDeps(db: D1Database): AuthDeps & { readonly sent: Email[]; settle: () => Promise<void> } {
  const sent: Email[] = [];
  const pending: Promise<unknown>[] = [];
  return {
    db,
    sent,
    sender: { send: (email) => { sent.push(email); return Promise.resolve(); } },
    waitUntil: (promise) => { pending.push(promise); },
    log: () => undefined,
    settle: async () => { await Promise.all(pending.splice(0)); },
  };
}
