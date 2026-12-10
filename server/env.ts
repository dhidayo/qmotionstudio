/**
 * What the Worker is given: its bindings, its settings and its secrets (D-187).
 *
 * The D1 and assets types are written out here rather than taken from
 * `@cloudflare/workers-types`, whose globals clash with the DOM types the app
 * is checked against in the same `tsc` run. Only what this code calls is
 * declared; D1 itself has more.
 */

export type D1Result<T> = {
  readonly results: T[];
  readonly success: boolean;
  readonly meta: { readonly changes: number; readonly last_row_id: number };
};

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  run(): Promise<D1Result<unknown>>;
}

export interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]>;
  exec(query: string): Promise<unknown>;
}

/** Workers static assets: the built app in `dist/`. */
export interface AssetsBinding {
  fetch(request: Request): Promise<Response>;
}

export interface Env {
  readonly DB: D1Database;
  readonly ASSETS: AssetsBinding;

  // Settings (wrangler.jsonc `vars`).
  /** The site's own address, such as https://studio.example.com. */
  readonly APP_URL: string;
  /** Other addresses the app is opened at, comma-separated: in development, Vite's. */
  readonly EXTRA_ORIGINS?: string;
  /** The passkey relying party: the site's domain, without scheme or port. */
  readonly PASSKEY_RP_ID: string;
  /** "Q Motion Studio <sign-in@…>", a sender the email service has verified. */
  readonly EMAIL_FROM: string;

  // Secrets (`wrangler secret put`, or `.dev.vars` locally).
  readonly BETTER_AUTH_SECRET: string;
  readonly TURNSTILE_SECRET_KEY: string;
  /** Comma-separated. Never written in code, tests or commits (D-187). */
  readonly ADMIN_EMAILS?: string;
  readonly GOOGLE_CLIENT_ID?: string;
  readonly GOOGLE_CLIENT_SECRET?: string;
  readonly RESEND_API_KEY?: string;
  /**
   * Bank details for orders by hand (D-190), as JSON, one entry a currency
   * (server/orders/payment.ts). Never in code or commits; until it holds real
   * values, buyers are told the details follow by email.
   */
  readonly PAYMENT_DETAILS?: string;
}

/** What only the Worker's entry can give: the build flag, and the runtime's waitUntil. */
export type Runtime = {
  /**
   * True only in the `dev` environment's build (wrangler.jsonc `define`), so the
   * development tools are not merely switched off in production but absent.
   */
  readonly dev: boolean;
  /** Work that may finish after the answer has gone, such as sending an email. */
  readonly waitUntil: (promise: Promise<unknown>) => void;
};
