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

/**
 * R2, as cloud save uses it (D-195): whole objects, and large ones in parts.
 * Written out for the same reason as D1's types above; only what is called.
 */
export interface R2ObjectBody {
  readonly key: string;
  readonly size: number;
  readonly body: ReadableStream<Uint8Array>;
  readonly httpMetadata?: { readonly contentType?: string };
}

export interface R2Object {
  readonly key: string;
  readonly size: number;
}

export interface R2UploadedPart {
  readonly partNumber: number;
  readonly etag: string;
}

export interface R2MultipartUpload {
  readonly key: string;
  readonly uploadId: string;
  uploadPart(partNumber: number, value: ArrayBuffer | Uint8Array): Promise<R2UploadedPart>;
  complete(parts: R2UploadedPart[]): Promise<R2Object>;
  abort(): Promise<void>;
}

export interface R2Bucket {
  head(key: string): Promise<R2Object | null>;
  get(key: string): Promise<R2ObjectBody | null>;
  put(key: string, value: ArrayBuffer | Uint8Array, options?: { readonly httpMetadata?: { readonly contentType?: string } }): Promise<R2Object | null>;
  delete(keys: string | string[]): Promise<void>;
  createMultipartUpload(key: string, options?: { readonly httpMetadata?: { readonly contentType?: string } }): Promise<R2MultipartUpload>;
  resumeMultipartUpload(key: string, uploadId: string): R2MultipartUpload;
}

/** Workers static assets: the built app in `dist/`. */
export interface AssetsBinding {
  fetch(request: Request): Promise<Response>;
}

export interface Env {
  readonly DB: D1Database;
  readonly ASSETS: AssetsBinding;
  /**
   * Cloud save's photos, clips and tracks (D-195). Optional: until R2 is
   * switched on for the account, a Worker without it answers the cloud
   * routes with "not available" and everything else works as before.
   */
  readonly MEDIA?: R2Bucket;

  // Settings (wrangler.jsonc `vars`).
  /** The site's own address, such as https://studio.example.com. */
  readonly APP_URL: string;
  /** Other addresses the app is opened at, comma-separated: in development, Vite's. */
  readonly EXTRA_ORIGINS?: string;
  /** The passkey relying party: the site's domain, without scheme or port. */
  readonly PASSKEY_RP_ID: string;
  /** The product name and a sender the email service has verified: "Name <sign-in@…>". */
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

  /*
   * Posting to social media (D-226), built and switched off. Off unless
   * SOCIAL_POSTING is "on", SOCIAL_TOKEN_KEY is set, and a platform has both
   * its id and secret (server/social/settings.ts). Never set to "on" in
   * wrangler.jsonc until the owner is ready; docs/social-posting.md.
   */
  /** A var: "on" to switch it on. */
  readonly SOCIAL_POSTING?: string;
  /** 32 random bytes, base64: encrypts the platforms' tokens and signs file addresses. */
  readonly SOCIAL_TOKEN_KEY?: string;
  /** Comma-separated addresses that may use it while the platforms review the app. Never in code or commits. */
  readonly SOCIAL_TESTERS?: string;
  readonly FACEBOOK_APP_ID?: string;
  readonly FACEBOOK_APP_SECRET?: string;
  readonly INSTAGRAM_APP_ID?: string;
  readonly INSTAGRAM_APP_SECRET?: string;
  readonly LINKEDIN_CLIENT_ID?: string;
  readonly LINKEDIN_CLIENT_SECRET?: string;
  readonly YOUTUBE_CLIENT_ID?: string;
  readonly YOUTUBE_CLIENT_SECRET?: string;
  readonly TIKTOK_CLIENT_KEY?: string;
  readonly TIKTOK_CLIENT_SECRET?: string;
  readonly X_CLIENT_ID?: string;
  readonly X_CLIENT_SECRET?: string;
  /**
   * AI design (D-230): the model provider's key, and the switch. AI is off
   * unless both are set and the switch is "1"; it goes to the test version
   * first. The key is never written in code, tests or commits.
   */
  readonly ANTHROPIC_API_KEY?: string;
  readonly AI_DESIGN_ENABLED?: string;
  /**
   * Subtitles (D-239): Cloudflare's speech recognition, through the Workers
   * AI binding, and the switch. Off unless the binding exists and the switch
   * is "1". The sound sent is not stored or logged.
   */
  readonly AI?: WorkersAi;
  readonly CAPTIONS_ENABLED?: string;
}

/** The little of the Workers AI binding that subtitles use (D-239). */
export interface WorkersAi {
  run(model: string, inputs: Record<string, unknown>): Promise<unknown>;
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
  /**
   * DNS TXT lookups for a team's company domain (D-201). The Worker leaves it
   * out and uses Cloudflare's DNS over HTTPS; tests give a stand-in, so they
   * never touch the network.
   */
  readonly lookupTxt?: (name: string) => Promise<readonly string[]>;
};
