import { parseAdminEmails } from './admin';
import type { Env } from './env';
import { parsePaymentDetails, type PaymentDetails } from './orders/payment';

/**
 * The Worker's settings, read once and checked (D-187).
 *
 * A production Worker with a missing secret or a placeholder address stops
 * with a plain error rather than running half-configured: an auth server that
 * quietly falls back to a default secret, or that trusts the wrong origin, is
 * worse than one that does not start.
 */
export type AppConfig = {
  readonly dev: boolean;
  /** The site's own origin, such as https://studio.example.com. */
  readonly appUrl: string;
  /** Every origin the app is opened at: the site's own first. */
  readonly origins: readonly string[];
  readonly rpId: string;
  readonly emailFrom: string;
  readonly secret: string;
  readonly turnstileSecret: string;
  readonly adminEmails: ReadonlySet<string>;
  readonly google: { readonly clientId: string; readonly clientSecret: string } | null;
  readonly resendApiKey: string | null;
  /** Where buyers send money (D-190): only the complete, real entries. */
  readonly paymentDetails: PaymentDetails;
};

export class ConfigError extends Error {}

function origin(value: string, name: string): string {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new ConfigError(`${name} is not an address: "${value}".`);
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new ConfigError(`${name} must be an http or https address.`);
  return url.origin;
}

export function readConfig(env: Env, dev: boolean): AppConfig {
  const appUrl = origin(env.APP_URL, 'APP_URL');
  const extra = (env.EXTRA_ORIGINS ?? '').split(',').map((value) => value.trim()).filter((value) => value !== '');
  const origins = [appUrl, ...extra.map((value) => origin(value, 'EXTRA_ORIGINS'))];
  const secret = env.BETTER_AUTH_SECRET;
  const googleId = env.GOOGLE_CLIENT_ID?.trim() ?? '';
  const googleSecret = env.GOOGLE_CLIENT_SECRET?.trim() ?? '';
  const resend = env.RESEND_API_KEY?.trim() ?? '';

  if (typeof secret !== 'string' || secret.length < 32) {
    throw new ConfigError('BETTER_AUTH_SECRET must be set, at least 32 characters (openssl rand -base64 32).');
  }
  if (!env.TURNSTILE_SECRET_KEY) throw new ConfigError('TURNSTILE_SECRET_KEY must be set.');
  if (!env.PASSKEY_RP_ID) throw new ConfigError('PASSKEY_RP_ID must be set.');

  if (!dev) {
    // Production: real addresses over https, and a way to send the codes.
    for (const value of origins) {
      if (!value.startsWith('https://')) throw new ConfigError(`In production every origin must be https: ${value}.`);
      if (/\.example\.(com|test)$/.test(new URL(value).hostname)) throw new ConfigError(`APP_URL is still the placeholder (${value}).`);
    }
    if (resend === '') throw new ConfigError('RESEND_API_KEY must be set in production: sign-in codes are sent by email.');
    if (/^[123]x0{20,}AA$/.test(env.TURNSTILE_SECRET_KEY)) throw new ConfigError('TURNSTILE_SECRET_KEY is a test key.');
  }

  let paymentDetails: PaymentDetails;
  try {
    paymentDetails = parsePaymentDetails(env.PAYMENT_DETAILS);
  } catch {
    throw new ConfigError('PAYMENT_DETAILS is not valid JSON. See .dev.vars.example for its shape.');
  }

  return {
    dev,
    appUrl,
    origins,
    rpId: env.PASSKEY_RP_ID.trim(),
    emailFrom: env.EMAIL_FROM.trim(),
    secret,
    turnstileSecret: env.TURNSTILE_SECRET_KEY.trim(),
    adminEmails: parseAdminEmails(env.ADMIN_EMAILS),
    // Google is offered only when both halves are there.
    google: googleId !== '' && googleSecret !== '' ? { clientId: googleId, clientSecret: googleSecret } : null,
    resendApiKey: resend === '' ? null : resend,
    paymentDetails,
  };
}
