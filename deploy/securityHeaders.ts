/**
 * The security headers, as a pure builder (D-094, D-187).
 *
 * Kept apart from deploy/headers.ts, which reads files from disk at build
 * time, so the Cloudflare Worker (server/) can import the same definitions:
 * the build writes them into `_headers` for the pages and files, and the
 * Worker sends them with every `/api` answer. One definition, so the two can
 * never drift apart.
 */

/** Cloudflare Turnstile, the check on "Email me a code" (D-187): its script and its frame. */
export const TURNSTILE_ORIGIN = 'https://challenges.cloudflare.com';

/** Where a Google account's picture comes from (src/account/profileRules.ts `avatarSource`). */
export const GOOGLE_PICTURES = 'https://lh3.googleusercontent.com';

/**
 * The Content Security Policy, reasoned from what the bundle actually does.
 *
 *   the boot script's hash  the one inline script, `route-boot.js` (D-175).
 *   'wasm-unsafe-eval'  the HEIC decoder and the AAC encoder are WebAssembly.
 *                       Nothing in the bundle uses eval or new Function, so
 *                       the far broader 'unsafe-eval' is not needed.
 *   worker-src blob:    Mediabunny starts its helper workers from in-memory
 *                       scripts; the export worker itself is a same-origin file.
 *   style 'unsafe-inline'  React's style attributes are inline styles. Scripts
 *                       stay strict, which is where the protection matters.
 *   blob: and data:     the user's own photos, clips and exports live in memory
 *                       as blob URLs; nothing is fetched from anywhere else.
 *   Turnstile           the one third party (D-187): its script and its frame,
 *                       shown only in the sign-in sheet. Signing in with
 *                       Google is a full page visit to Google, which no
 *                       directive here governs, and the account calls are
 *                       same-origin (`connect-src 'self'`).
 *
 *   Google pictures     a Google sign-in's profile picture (D-204), shown as
 *                       the account's avatar until the person uploads their
 *                       own, from Google's picture host only, without a referrer.
 *
 * Fonts, samples and templates all ship with the app, which is the policy's
 * way of stating §9's promise: a person's projects never leave the device.
 */
export function contentSecurityPolicy(routeBootHash: string): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'wasm-unsafe-eval' '${routeBootHash}' ${TURNSTILE_ORIGIN}`,
    "worker-src 'self' blob:",
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' blob: data: ${GOOGLE_PICTURES}`,
    "media-src 'self' blob:",
    "font-src 'self' data:",
    "connect-src 'self' blob: data:",
    `frame-src ${TURNSTILE_ORIGIN}`,
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

/**
 * Two years, every subdomain. Not `preload`: that is a promise to browsers
 * about the owner's whole domain, for the owner to make (D-187).
 */
export const STRICT_TRANSPORT_SECURITY = 'max-age=63072000; includeSubDomains';

/** Sent with every page and file. */
export function securityHeaders(routeBootHash: string): Record<string, string> {
  return {
    'Content-Security-Policy': contentSecurityPolicy(routeBootHash),
    'Strict-Transport-Security': STRICT_TRANSPORT_SECURITY,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    // Passkeys are WebAuthn, which these leave alone; payment and the rest are off.
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()',
    'X-Frame-Options': 'DENY',
  };
}

/**
 * Sent with every `/api` answer: JSON, never a page, so the strictest policy,
 * and never stored by the browser or a cache on the way.
 */
export function apiHeaders(): Record<string, string> {
  return {
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
    'Strict-Transport-Security': STRICT_TRANSPORT_SECURITY,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'X-Frame-Options': 'DENY',
    'Cache-Control': 'no-store',
  };
}
